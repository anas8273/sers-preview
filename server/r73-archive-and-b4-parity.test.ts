import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeGradeRows,
  parseDelimitedRowsLocally,
} from "../client/src/lib/browser-xlsx-parser";
import { DiagValidationError } from "../shared/m7a-diagnostics-contracts";
import {
  GIFTED_TEACHER_STANDARDS,
  SPECIAL_ED_STANDARDS,
} from "../client/src/lib/all-jobs-standards";
import { JOB_TYPES } from "../client/src/components/evidence/pe-jobs";
import {
  resolveUserFacingCatalogBoundaryNote,
  resolveUserFacingSectionStatus,
  stripInternalAuditCodes,
  USER_FACING_CATALOG_META,
} from "../shared/catalog-status";
import { parseLocalGradeCsv } from "../shared/local-csv-helper";
import {
  effectiveAssignmentStatus,
  isAssignmentArchivedMetadata,
  isAssignmentWritableNow,
} from "./assignment-db";
import { assignmentRouter } from "./assignment-router";
import { commerceRouter } from "./commerce-router";
import { WorkArchiveAccessError, WorkArchiveConflictError } from "./domain-db";
import { domainRouter } from "./domain-router";
import {
  resolveSmtpConfigFromEnv,
  resolveSmtpDomain,
} from "./password-reset-service";
import { appRouter } from "./root-router";

const makeCallerCtx = (userId: number | null = 9001, role: "user" | "admin" = "user") =>
  ({
    user:
      userId === null
        ? null
        : {
            id: userId,
            openId: `r73-test-user-${userId}`,
            name: "مستخدم اختباري",
            email: null,
            loginMethod: "standalone",
            role,
            createdAt: new Date(),
            updatedAt: new Date(),
            lastSignedIn: new Date(),
          },
    req: {} as any,
    res: {} as any,
  }) as any;

describe("R73-NEW-01: Real server archive mutations (domain.work.archive & assignment.archive)", () => {
  it("mounts domain.work.archive and assignment.archive on appRouter with strict validation & auth guards", async () => {
    const unauthCaller = appRouter.createCaller(makeCallerCtx(null));
    await expect(unauthCaller.domain.work.archive({ id: 1 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(unauthCaller.assignment.archive({ assignmentId: 1 })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    const domainCaller = domainRouter.createCaller(makeCallerCtx(9001));
    await expect(domainCaller.work.archive({ id: 0 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      domainCaller.work.archive({ id: 1, reason: "x".repeat(501) }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      (domainCaller.work.archive as any)({ id: 1, unexpectedKey: true }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    const assignmentCaller = assignmentRouter.createCaller(makeCallerCtx(9001));
    await expect(assignmentCaller.archive({ assignmentId: 0 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      assignmentCaller.archive({ assignmentId: 1, reason: "x".repeat(501) }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      (assignmentCaller.archive as any)({ assignmentId: 1, unexpectedKey: true }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("marks archived assignments as effectiveStatus='archived' and non-writable while keeping active ones writable", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    const baseWindow = {
      startsAt: new Date("2026-12-01T00:00:00Z"),
      endsAt: new Date("2027-01-31T23:59:59Z"),
    };

    expect(isAssignmentArchivedMetadata(null)).toBe(false);
    expect(isAssignmentArchivedMetadata({})).toBe(false);
    expect(isAssignmentArchivedMetadata({ archivedAt: "   " })).toBe(false);
    expect(isAssignmentArchivedMetadata({ archivedAt: "2026-12-23T09:00:00.000Z" })).toBe(true);

    const activeRow = {
      ...baseWindow,
      status: "active" as const,
      scopeJson: null,
    };
    expect(effectiveAssignmentStatus(activeRow, now)).toBe("active");
    expect(isAssignmentWritableNow(activeRow, now)).toBe(true);

    const archivedActiveRow = {
      ...baseWindow,
      status: "active" as const,
      scopeJson: { archivedAt: "2026-12-23T09:00:00.000Z", archivedByUserId: 1 },
    };
    expect(effectiveAssignmentStatus(archivedActiveRow, now)).toBe("archived");
    expect(isAssignmentWritableNow(archivedActiveRow, now)).toBe(false);

    const archivedExpiredRow = {
      ...baseWindow,
      status: "expired" as const,
      scopeJson: { archivedAt: "2026-12-23T09:00:00.000Z", archivedByUserId: 1 },
    };
    expect(effectiveAssignmentStatus(archivedExpiredRow, now)).toBe("archived");
    expect(isAssignmentWritableNow(archivedExpiredRow, now)).toBe(false);
  });

  it("enforces role authorization, approved-only archival, version preservation, and audit logging in server modules", () => {
    expect(new WorkArchiveAccessError().name).toBe("WorkArchiveAccessError");
    expect(new WorkArchiveConflictError().name).toBe("WorkArchiveConflictError");

    const domainDbSrc = readFileSync(resolve(import.meta.dirname, "domain-db.ts"), "utf8");
    expect(domainDbSrc).toContain("export async function archiveWorkItemForUser(");
    expect(domainDbSrc).toContain('action: "work.archived"');
    expect(domainDbSrc).toContain('work.status !== "approved"');
    expect(domainDbSrc).toContain('member.role !== "owner" && member.role !== "admin"');
    expect(domainDbSrc).toContain('if (work.status === "archived") throw new WorkVersionConflictError()');

    const domainRouterSrc = readFileSync(resolve(import.meta.dirname, "domain-router.ts"), "utf8");
    expect(domainRouterSrc).toContain("if (error instanceof WorkArchiveAccessError) throw forbidden(error.message)");
    expect(domainRouterSrc).toContain("if (error instanceof WorkArchiveConflictError) throw conflict(error.message)");

    const assignmentDbSrc = readFileSync(resolve(import.meta.dirname, "assignment-db.ts"), "utf8");
    expect(assignmentDbSrc).toContain("export async function archiveWorkAssignmentForUser(");
    expect(assignmentDbSrc).toContain('action: "assignment.archived"');
    expect(assignmentDbSrc).toContain("cancelContextualRemindersForTarget");
  });
});

describe("R73-NEW-12: Pillar 6 / B4 grade parser parity (duplicates, exact row/col errors, delimiters, scaleMax)", () => {
  it("browser-xlsx-parser deduplicates duplicate students without double-counting and records exact 1-based rows", () => {
    const rows = [
      ["اسم الطالب", "الدرجة"],
      ["سارة العتيبي", "18"],
      ["خالد الحربي", "12"],
      ["سارة العتيبي", "20"], // duplicate row 4 — must NOT double count or inflate mean
      ["نورة القحطاني", "غائب"],
      ["فيصل الدوسري", "0"],
    ];

    const summary = analyzeGradeRows(rows, 20);
    expect(summary.count).toBe(3); // سارة (18), خالد (12), فيصل (0)
    expect(summary.absentCount).toBe(1);
    expect(summary.mean).toBe(10); // (18 + 12 + 0) / 3 = 10
    expect(summary.duplicateStudents).toEqual([
      { studentLabel: "سارة العتيبي", rows: [2, 4] },
    ]);
    expect(summary.warnings.some(w => w.includes("الصف 4") && w.includes("الصف 2"))).toBe(true);
  });

  it("browser-xlsx-parser enforces explicit scaleMax (12/20 valid, 25/20 rejected with exact 1-based row & column)", () => {
    const valid = analyzeGradeRows(
      [
        ["الطالب", "الاختبار"],
        ["أحمد", "12"],
        ["سالم", "20"],
      ],
      20,
    );
    expect(valid.maxScore).toBe(20);
    expect(valid.mean).toBe(16);
    expect(valid.count).toBe(2);

    let thrown: unknown;
    try {
      analyzeGradeRows(
        [
          ["الطالب", "الاختبار"],
          ["أحمد", "12"],
          ["سالم", "25"],
        ],
        20,
      );
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(DiagValidationError);
    const msg = (thrown as Error).message;
    expect(msg).toContain("الصف 3");
    expect(msg).toContain("العمود 2");
  });

  it("browser-xlsx-parser handles 0/50/75/100/absent exact mean 56.25 and multi-delimiter CSV/TSV", () => {
    const semiRows = parseDelimitedRowsLocally("الاسم;الدرجة\nط1;0\nط2;50\nط3;75\nط4;100\nط5;غائب");
    const summary = analyzeGradeRows(semiRows, 100);
    expect(summary.count).toBe(4);
    expect(summary.absentCount).toBe(1);
    expect(summary.mean).toBe(56.25);

    const tsvRows = parseDelimitedRowsLocally("الاسم\tالدرجة\nأمل\t15\nبدر\t18");
    expect(analyzeGradeRows(tsvRows, 20).mean).toBe(16.5);
  });

  it("local-csv-helper supports multi-delimiters, dynamic maxScore (12/20 valid, 25/20 rejected w/ row & col), and duplicate detection", () => {
    const semiCsv = [
      "أحمد;12,5",
      "سارة;25",
      "أحمد;18",
      "خالد;غائب",
      "نورة;معفى",
      "فهد;٠",
      "سالم;-3",
    ].join("\n");

    const res = parseLocalGradeCsv(semiCsv, { maxScore: 20 });
    expect(res.rows).toEqual([
      { name: "أحمد", score: 12.5 },
      { name: "فهد", score: 0 },
    ]);
    expect(res.duplicateRows).toEqual([
      { rowNumber: 3, firstRowNumber: 1, name: "أحمد", rawScore: "18" },
    ]);
    expect(res.invalidRows).toHaveLength(2);
    expect(res.invalidRows[0]).toMatchObject({
      rowNumber: 2,
      columnNumber: 2,
      name: "سارة",
      score: 25,
    });
    expect(res.invalidRows[0]!.reason).toContain("الصف 2");
    expect(res.invalidRows[0]!.reason).toContain("العمود 2");
    expect(res.invalidRows[1]).toMatchObject({
      rowNumber: 7,
      columnNumber: 2,
      name: "سالم",
      score: -3,
    });
    expect(res.entries.find(e => e.name === "خالد")?.status).toBe("absent");
    expect(res.entries.find(e => e.name === "نورة")?.status).toBe("exempt");

    // Arabic comma delimiter + Arabic decimal separator (٫) + Arabic-Indic digits
    const arabicCsv = "ليلى،١٢٫٥\nمها،١٩";
    const arabicRes = parseLocalGradeCsv(arabicCsv, { maxScore: 20 });
    expect(arabicRes.rows).toEqual([
      { name: "ليلى", score: 12.5 },
      { name: "مها", score: 19 },
    ]);
    expect(arabicRes.invalidRows).toEqual([]);
    expect(arabicRes.duplicateRows).toEqual([]);
  });
});

describe("R73-NEW-05 & R73-NEW-06: Pillar 1 Saudi MoE Ed.2 standards integrity", () => {
  it("SPECIAL_ED_STANDARDS se-std-9 (الإدارة الصفية) contains classroom management indicators, not diagnostic testing", () => {
    const std9 = SPECIAL_ED_STANDARDS.find(s => s.id === "se-std-9");
    expect(std9).toBeDefined();
    expect(std9!.title).toContain("الإدارة الصفية");
    expect(std9!.weight).toBe(5);
    const texts = std9!.items.map(item => item.text).join(" | ");
    expect(texts).not.toContain("التقييم التشخيصي الشامل");
    expect(texts).not.toContain("الاختبارات المقننة");
    expect(texts).toMatch(/بيئة صفية|الروتين الصفي|السلوك|وقت الحصة/);
  });

  it("pe-jobs.ts exposes gifted teacher standards (100% weight) and marks supervisor hasStandards=false per MoE Ed.2", () => {
    const gifted = JOB_TYPES.find(j => j.id === "gifted");
    expect(gifted).toBeDefined();
    expect(gifted!.hasStandards).toBe(true);
    expect(gifted!.criteria.length).toBeGreaterThanOrEqual(10);
    const giftedWeight = GIFTED_TEACHER_STANDARDS.reduce((sum, s) => sum + s.weight, 0);
    expect(giftedWeight).toBe(100);

    const supervisor = JOB_TYPES.find(j => j.id === "supervisor");
    expect(supervisor).toBeDefined();
    expect(supervisor!.hasStandards).toBe(false);
    expect(supervisor!.desc).toContain("50%");
  });
});

describe("R73-NEW-13 & R73-NEW-14: Audit-code hygiene in user-facing commerce/catalog copy & SMTP domain defaults", () => {
  it("strips internal audit codes (O001/O003/ADJ-*) from commerce errors and user-facing catalog helpers", async () => {
    const prevSandbox = process.env.SERS_COMMERCE_SANDBOX;
    try {
      const caller = commerceRouter.createCaller(makeCallerCtx(9001));

      process.env.SERS_COMMERCE_SANDBOX = "0";
      await expect(
        caller.sandboxPurchase({ productId: 1, idempotencyKey: "r73-display-only-check" }),
      ).rejects.toSatisfy((err: Error) => !/\b(?:O001|O003|ADJ-\d+|handleSandboxWebhook)\b/.test(err.message));

      process.env.SERS_COMMERCE_SANDBOX = "1";
      await expect(
        caller.sandboxPurchase({ productId: 1, idempotencyKey: "r73-sandbox-direct-check" }),
      ).rejects.toSatisfy((err: Error) => !/\b(?:O001|O003|ADJ-\d+|handleSandboxWebhook)\b/.test(err.message));
    } finally {
      if (prevSandbox === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prevSandbox;
    }

    const sandboxSrc = readFileSync(resolve(import.meta.dirname, "commerce-sandbox.ts"), "utf8");
    const thrownMessages = Array.from(
      sandboxSrc.matchAll(/new Commerce(?:Access|Conflict|NotFound)Error\(\s*"([^"]+)"/g),
      m => m[1] ?? "",
    );
    expect(thrownMessages.length).toBeGreaterThan(0);
    for (const msg of thrownMessages) {
      expect(msg).not.toMatch(/\b(?:O001|O003|ADJ-\d+)\b/);
    }

    for (const meta of Object.values(USER_FACING_CATALOG_META)) {
      expect(meta.label).not.toMatch(/\b(?:O001|O003|ADJ-\d+)\b/);
      expect(meta.description).not.toMatch(/\b(?:O001|O003|ADJ-\d+)\b/);
    }
    expect(resolveUserFacingCatalogBoundaryNote("12-6") ?? "").not.toMatch(/\b(?:O001|O003|ADJ-\d+)\b/);
    expect(
      resolveUserFacingSectionStatus(
        { id: "11", services: [{ id: "11-1", mode: "store" }] },
        false,
      ).label,
    ).not.toMatch(/\b(?:O001|O003|ADJ-\d+)\b/);
    expect(stripInternalAuditCodes("الشراء غير مسموح (O001) وفق ADJ-07")).toBe("الشراء غير مسموح وفق");
  });

  it("derives SMTP domain from SERS_SMTP_FROM or APP_PUBLIC_ORIGIN and never defaults to sers.local", () => {
    expect(resolveSmtpDomain("no-reply@sers.edu.sa", {})).toBe("sers.edu.sa");
    expect(resolveSmtpDomain("", { APP_PUBLIC_ORIGIN: "https://portal.sers.edu.sa/app" })).toBe(
      "portal.sers.edu.sa",
    );
    expect(resolveSmtpDomain("no-reply@sers.local", {})).toBe("localhost");
    expect(resolveSmtpDomain(undefined, {})).toBe("localhost");

    const prevHost = process.env.SERS_SMTP_HOST;
    const prevPort = process.env.SERS_SMTP_PORT;
    const prevFrom = process.env.SERS_SMTP_FROM;
    const prevOrigin = process.env.APP_PUBLIC_ORIGIN;
    try {
      process.env.SERS_SMTP_HOST = "127.0.0.1";
      process.env.SERS_SMTP_PORT = "2525";
      delete process.env.SERS_SMTP_FROM;
      process.env.APP_PUBLIC_ORIGIN = "https://sers.edu.sa";
      const cfg = resolveSmtpConfigFromEnv();
      expect(cfg).not.toBeNull();
      expect(cfg!.from).toBe("no-reply@sers.edu.sa");
      expect(cfg!.from).not.toContain("sers.local");

      delete process.env.APP_PUBLIC_ORIGIN;
      const fallbackCfg = resolveSmtpConfigFromEnv();
      expect(fallbackCfg).not.toBeNull();
      expect(fallbackCfg!.from).toBe("no-reply@localhost");
      expect(fallbackCfg!.from).not.toContain("sers.local");
    } finally {
      if (prevHost === undefined) delete process.env.SERS_SMTP_HOST;
      else process.env.SERS_SMTP_HOST = prevHost;
      if (prevPort === undefined) delete process.env.SERS_SMTP_PORT;
      else process.env.SERS_SMTP_PORT = prevPort;
      if (prevFrom === undefined) delete process.env.SERS_SMTP_FROM;
      else process.env.SERS_SMTP_FROM = prevFrom;
      if (prevOrigin === undefined) delete process.env.APP_PUBLIC_ORIGIN;
      else process.env.APP_PUBLIC_ORIGIN = prevOrigin;
    }

    const pwdSrc = readFileSync(resolve(import.meta.dirname, "password-reset-service.ts"), "utf8");
    expect(pwdSrc).not.toMatch(/EHLO\s+sers\.local|HELO\s+sers\.local|no-reply@sers\.local/);
  });
});
