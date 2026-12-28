import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  parentAbsenceExcuses,
  parentDisclosurePackets,
} from "../drizzle/launch-ops";
import { auditLogs, users } from "../drizzle/schema";
import { schoolStudentAliases } from "../drizzle/school-health";
import {
  CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
  CLASSROOM_VISIT_CRITERIA_25,
  CLASSROOM_VISIT_DOMAINS_5,
  computeClassroomVisitScore,
  computeSaudiWorkingDaysDeadlineIso,
  ETEC_READINESS_BOOKLETS_11,
  LEGACY_PDF_AUDIT_CHECKS,
  PAPERLESS_ALREADY_SIGNED_CODE,
  PAPERLESS_DIAGNOSIS_LEAK_CODE,
  PAPERLESS_PACKET_UNAVAILABLE_CODE,
  PAPERLESS_TOOL_CATALOG_10,
  PAPERLESS_TOOL_KINDS_10,
  VOICE_FILL_ROLE_TEMPLATES_18,
} from "../shared/launch-ops-contracts";
import { CANONICAL_SAUDI_ROLES_18 } from "../shared/role-pack-registry";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  assertParentDisclosurePrivacyWall,
  buildPaperlessReceiptPdfHtml,
  computeSignatureSvgHash,
  resetPaperlessRateLimitersForTests,
  sanitizeAndValidateSignatureSvg,
} from "./v8-parent-paperless-router";

const SAMPLE_SIGNATURE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 140"><path d="M 24 92 C 68 38, 124 38, 168 88 S 260 112, 340 52" fill="none" stroke="#0f3d2e" stroke-width="3" stroke-linecap="round"/></svg>';

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.100.1.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s10a-paperless-${user.id}`,
          name: user.name,
          email: `s10a-paperless-${user.id}@sers.test`,
          loginMethod: "standalone",
          role: user.role ?? "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as TrpcContext["user"])
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

function callPaperless(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).paperless;
}

// ─── 1. Hermetic Contract, Privacy Wall, SVG & Commercial PDF HTML Checks ────

describe("v8.1-S10a PAPERLESS — Shared Contracts, PDPL Privacy Wall & Commercial PDF HTML", () => {
  it("exports exact 10 paperless tools, 11 ETEC booklets, 25 classroom criteria, 18 voice roles & PDF audit checks with zero forbidden terms", () => {
    expect(PAPERLESS_TOOL_KINDS_10).toHaveLength(10);
    expect(PAPERLESS_TOOL_CATALOG_10).toHaveLength(10);
    expect(ETEC_READINESS_BOOKLETS_11).toHaveLength(11);
    expect(CLASSROOM_VISIT_DOMAINS_5).toHaveLength(5);
    expect(CLASSROOM_VISIT_CRITERIA_25).toHaveLength(25);
    expect(VOICE_FILL_ROLE_TEMPLATES_18).toHaveLength(18);
    expect(VOICE_FILL_ROLE_TEMPLATES_18.map(t => t.roleId)).toEqual(
      CANONICAL_SAUDI_ROLES_18.map(r => r.id),
    );
    expect(LEGACY_PDF_AUDIT_CHECKS.length).toBeGreaterThanOrEqual(8);

    const serialized = JSON.stringify({
      PAPERLESS_TOOL_CATALOG_10,
      ETEC_READINESS_BOOKLETS_11,
      CLASSROOM_VISIT_CRITERIA_25,
      VOICE_FILL_ROLE_TEMPLATES_18,
      LEGACY_PDF_AUDIT_CHECKS,
    });
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
    for (const tool of PAPERLESS_TOOL_CATALOG_10) {
      expect(containsMedicalDiagnosisLeak(tool.defaultSummaryTemplateAr)).toBe(
        false,
      );
      expect(containsMedicalDiagnosisLeak(tool.legalFooterAr)).toBe(false);
    }
  });

  it("computes 25-criteria weighted classroom score (/100) and 5 Saudi working-day appeal SLA accurately", () => {
    const all5 = Object.fromEntries(
      CLASSROOM_VISIT_CRITERIA_25.map(c => [c.id, 5]),
    );
    const perfect = computeClassroomVisitScore(all5);
    expect(perfect.weightedScore100).toBe(100);
    expect(perfect.averageScale5).toBe(5);
    expect(perfect.domainAverages).toHaveLength(5);

    const all3 = Object.fromEntries(
      CLASSROOM_VISIT_CRITERIA_25.map(c => [c.id, 3]),
    );
    expect(computeClassroomVisitScore(all3).weightedScore100).toBe(60);

    // 2026-10-18 is Sunday -> +5 Saudi working days (Mon,Tue,Wed,Thu,Sun) = 2026-10-25 (skips Fri 23 & Sat 24)
    expect(CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS).toBe(5);
    expect(computeSaudiWorkingDaysDeadlineIso("2026-10-18", 5)).toBe(
      "2026-10-25",
    );
  });

  it("rebuilds valid drawn & typed finger signatures cleanly and rejects ALL 5 XSS/breakout SVG vectors", () => {
    const clean = sanitizeAndValidateSignatureSvg(SAMPLE_SIGNATURE_SVG);
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(clean).toContain('viewBox="0 0 420 140"');
    expect(clean).toContain("<path ");
    expect(computeSignatureSvgHash(clean)).toBe(
      createHash("sha256").update(clean, "utf8").digest("hex"),
    );

    // Legitimate typed-signature fallback SVG (from SignaturePadCanvas) passes & rebuilds cleanly
    const typedSvg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 200" width="600" height="200" role="img" aria-label="توقيع إلكتروني نصي"><text x="300" y="108" text-anchor="middle" direction="rtl" fill="#0B3B2E" font-family="'Amiri','Tajawal',serif" font-size="40" font-style="italic" font-weight="700">سعد السبيعي</text><path d="M 110 144 Q 300 124 490 142" fill="none" stroke="#C8A24B" stroke-width="2.4" stroke-linecap="round" /></svg>`;
    const cleanTyped = sanitizeAndValidateSignatureSvg(typedSvg);
    expect(cleanTyped).toContain("سعد السبيعي");
    expect(cleanTyped).toContain("<text ");
    expect(cleanTyped).toContain("<path ");

    const wrappedBarePath = sanitizeAndValidateSignatureSvg("M 10 20 L 80 60");
    expect(wrappedBarePath).toContain("<svg");
    expect(wrappedBarePath).toContain('d="M 10 20 L 80 60"');

    // All 5 empirically verified bypass vectors from VETO audit + standard XSS vectors MUST throw BAD_REQUEST
    const maliciousVectors = [
      // 1. HTML breakout / full PDF defacement
      '<svg><path d="M0 0"/></svg><div style="position:fixed;inset:0;background:red;z-index:9999">FORGED</div><svg></svg>',
      // 2. Entity-encoded javascript: XSS & clickable PDF link
      '<svg><path d="M0 0"/><a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(1)"><text x="0" y="10">click</text></a></svg>',
      // 3. Embedded data:image/svg+xml via <image>
      '<svg><path d="M0 0"/><image href="data:image/svg+xml;base64,PHN2Zy8+"/></svg>',
      // 4. SVG SMIL animation <set>
      '<svg><path d="M0 0"/><set attributeName="onmouseover" to="alert(1)"/></svg>',
      // 5. External <use href>
      '<svg><path d="M0 0"/><use href="https://evil.example/payload.svg#p"/></svg>',
      // Additional hardening vectors
      '<svg><script>alert(1)</script><path d="M 0 0 L 10 10"/></svg>',
      '<svg onload="fetch(1)"><path d="M 0 0 L 10 10"/></svg>',
      '<svg style="position:fixed"><path d="M 0 0 L 10 10"/></svg>',
      '<svg><foreignObject><body xmlns="http://www.w3.org/1999/xhtml">X</body></foreignObject></svg>',
      '<svg><!-- comment --><path d="M0 0"/></svg>',
    ];
    for (const vector of maliciousVectors) {
      expect(() => sanitizeAndValidateSignatureSvg(vector)).toThrow();
    }
  });

  it("blocks raw medical diagnoses and Western/Arabic-Indic/dashed/spaced 10-digit National IDs at the PDPL Privacy Wall", () => {
    expect(() =>
      assertParentDisclosurePrivacyWall({
        approvedParentSummaryAr: "يرجى متابعة حالة الطالب المصاب بداء السكري",
      }),
    ).toThrow(PAPERLESS_DIAGNOSIS_LEAK_CODE);

    expect(() =>
      assertParentDisclosurePrivacyWall({
        approvedParentSummaryAr: "Student requires inhaler for asthma attacks",
      }),
    ).toThrow(PAPERLESS_DIAGNOSIS_LEAK_CODE);

    // Western, Arabic-Indic, dashed, and spaced Saudi National/Iqama IDs ALL blocked
    const idBypassPayloads = [
      "رقم الهوية الوطنية للطالب 1098765432",
      "رقم الهوية بالأرقام العربية ١٠٢٣٤٥٦٧٨٩",
      "رقم الهوية بالشرطات 1023-456-789",
      "رقم الهوية بالمسافات 1023 456 789",
      "إقامة بالشرطات العربية ٢١٢٣-٤٥٦-٧٨٩",
    ];
    for (const payload of idBypassPayloads) {
      expect(() =>
        assertParentDisclosurePrivacyWall({
          approvedParentSummaryAr: payload,
        }),
      ).toThrow(PAPERLESS_DIAGNOSIS_LEAK_CODE);
    }

    expect(() =>
      assertParentDisclosurePrivacyWall({
        titleAr: "إذن استئذان مبكر للطالب",
        approvedParentSummaryAr:
          "أقرّ أنا ولي أمر الطالب باستلامه من المدرسة قبل نهاية الدوام الرسمي.",
        studentAliasLabel: "STU-10-0042",
      }),
    ).not.toThrow();
  });

  it("renders signed receipt PDF HTML with headerMode='commercial', verifyCode12, SHA-256 hash & zero MoE impersonation", () => {
    const hash = computeSignatureSvgHash(SAMPLE_SIGNATURE_SVG);
    const html = buildPaperlessReceiptPdfHtml({
      schoolNameAr: "مدرسة الدرعية النموذجية الابتدائية",
      packet: {
        toolKind: "student_early_dismissal",
        titleAr: "إذن انصراف مبكر للطالب",
        approvedParentSummaryAr:
          "أقرّ باستلام الطالب من مقر المدرسة الساعة الحادية عشرة صباحًا وتحمّل مسؤولية مرافقته.",
        studentAliasLabel: "STU-10-0011",
        gradeSectionLabel: "الصف الخامس — أ",
        actionDateIso: "2026-10-18",
        verifyCode12: "ABCD2345EFGH",
        status: "signed",
        expiresAt: new Date("2026-10-20T12:00:00Z"),
        signedByName: "عبدالرحمن العتيبي",
        guardianRelationAr: "والد الطالب",
        guardianNoteAr: "شكرًا لتعاون إدارة المدرسة",
        signatureSvg: SAMPLE_SIGNATURE_SVG,
        signatureSvgHash: hash,
        signedAt: new Date("2026-10-18T08:15:00Z"),
      },
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("ABCD-2345-EFGH");
    expect(html).toContain(hash);
    expect(html).toContain("عبدالرحمن العتيبي");
    expect(html).toContain('data-paperless-signature-svg="true"');
    expect(html).toContain("<svg");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("قائدة مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL 8.4 `sers_qa` End-to-End Paperless Suite ──────────────────

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S10a PAPERLESS — Live MySQL 8.4 sers_qa Integration (LOG-05, 07, 26 + KS-06)",
  () => {
    const runTag = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let userAId = 0;
    let userBId = 0;
    let suspendedUserId = 0;
    let aliasAId = 0;
    let aliasBId = 0;
    const createdPacketIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL is set but getDb() returned null");

      const [orgARes] = await db.insert(organizations).values({
        name: `مدرسة بلا ورق أ (${runTag})`,
        slug: `s10a-ppl-org-a-${runTag}`,
        status: "active",
      });
      orgAId = Number(orgARes.insertId);

      const [orgBRes] = await db.insert(organizations).values({
        name: `مدرسة بلا ورق ب (${runTag})`,
        slug: `s10a-ppl-org-b-${runTag}`,
        status: "active",
      });
      orgBId = Number(orgBRes.insertId);

      const [uARes] = await db.insert(users).values({
        openId: `s10a-ppl-uA-${runTag}`,
        name: "أ. محمد القحطاني",
        email: `s10a-ppl-uA-${runTag}@sers.test`,
        role: "user",
      });
      userAId = Number(uARes.insertId);

      const [uBRes] = await db.insert(users).values({
        openId: `s10a-ppl-uB-${runTag}`,
        name: "أ. خالد الحربي",
        email: `s10a-ppl-uB-${runTag}@sers.test`,
        role: "user",
      });
      userBId = Number(uBRes.insertId);

      const [uCRes] = await db.insert(users).values({
        openId: `s10a-ppl-uC-${runTag}`,
        name: "أ. مستخدم موقوف",
        email: `s10a-ppl-uC-${runTag}@sers.test`,
        role: "user",
      });
      suspendedUserId = Number(uCRes.insertId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: userAId, role: "owner", status: "active" },
        { organizationId: orgBId, userId: userBId, role: "owner", status: "active" },
        {
          organizationId: orgAId,
          userId: suspendedUserId,
          role: "member",
          status: "suspended",
        },
      ]);

      const [aARes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgAId,
        aliasCode: `STU-A-${runTag}`,
        grade: "الصف الخامس",
        section: "أ",
        gender: "male",
        status: "active",
      });
      aliasAId = Number(aARes.insertId);

      const [aBRes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgBId,
        aliasCode: `STU-B-${runTag}`,
        grade: "الصف السادس",
        section: "ب",
        gender: "male",
        status: "active",
      });
      aliasBId = Number(aBRes.insertId);
    });

    beforeEach(() => {
      resetPaperlessRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      if (createdPacketIds.length > 0) {
        await db
          .delete(parentAbsenceExcuses)
          .where(inArray(parentAbsenceExcuses.packetId, createdPacketIds));
        await db
          .delete(parentDisclosurePackets)
          .where(inArray(parentDisclosurePackets.id, createdPacketIds));
      }
      await db
        .delete(auditLogs)
        .where(
          inArray(auditLogs.actorUserId, [userAId, userBId, suspendedUserId]),
        );
      await db
        .delete(schoolStudentAliases)
        .where(inArray(schoolStudentAliases.id, [aliasAId, aliasBId]));
      await db
        .delete(memberships)
        .where(inArray(memberships.organizationId, [orgAId, orgBId]));
      await db
        .delete(organizations)
        .where(inArray(organizations.id, [orgAId, orgBId]));
      await db
        .delete(users)
        .where(inArray(users.id, [userAId, userBId, suspendedUserId]));
    });

    it("enforces PDPL Privacy Wall (LOG-05, 07, 26): blocks medical diagnosis in createDisclosurePacket & exposes zero internal fields on /p/action/:token", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );

      // 1. Arabic medical diagnosis blocked (403 FORBIDDEN)
      await expect(
        callerA.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "counseling_interview",
          titleAr: "دعوة مقابلة توجيهية",
          approvedParentSummaryAr:
            "دعوة لمناقشة وضع الطالب الصحي بعد تشخيصه بالصرع ونوبات التشنج.",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(PAPERLESS_DIAGNOSIS_LEAK_CODE),
      });

      // 2. English medical diagnosis blocked
      await expect(
        callerA.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "school_trip_consent",
          titleAr: "موافقة رحلة مدرسية",
          approvedParentSummaryAr:
            "Please confirm consent despite severe peanut anaphylaxis history.",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(PAPERLESS_DIAGNOSIS_LEAK_CODE),
      });

      // Arabic-Indic & dashed Saudi National IDs blocked at createDisclosurePacket
      await expect(
        callerA.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "parent_pledge",
          titleAr: "تعهد ولي أمر",
          approvedParentSummaryAr: "بيانات الطالب برقم الهوية ١٠٢٣٤٥٦٧٨٩ للتوقيع.",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(PAPERLESS_DIAGNOSIS_LEAK_CODE),
      });

      await expect(
        callerA.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "parent_pledge",
          titleAr: "تعهد ولي أمر",
          approvedParentSummaryAr: "بيانات الطالب برقم الهوية 1023-456-789 للتوقيع.",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(PAPERLESS_DIAGNOSIS_LEAK_CODE),
      });

      // 3. Clean PDPL-safe summary succeeds & public view exposes ZERO internal columns
      const created = await callerA.createDisclosurePacket({
        organizationId: orgAId,
        studentAliasId: aliasAId,
        studentAliasLabel: `STU-A-${runTag}`,
        gradeSectionLabel: "الصف الخامس — أ",
        toolKind: "counseling_interview",
        titleAr: "دعوة لقاء توجيهي مع ولي الأمر",
        approvedParentSummaryAr:
          "تُدعى الأسرة الكريمة لحضور لقاء تربوي داعم لمتابعة التكيف الدراسي للطالب يوم الأربعاء القادم.",
      });
      createdPacketIds.push(created.packet.id);

      const anonCaller = callPaperless(makeCtx(null, "10.100.2.1"));
      const pub = await anonCaller.getPublicActionPacket({
        token: created.packet.actionToken,
      });

      expect(pub.schoolNameAr).toContain("مدرسة بلا ورق أ");
      expect(pub.approvedParentSummaryAr).toContain("لقاء تربوي داعم");
      expect(containsMedicalDiagnosisLeak(JSON.stringify(pub))).toBe(false);
      // Verify zero internal IDs / notes leak to public endpoint
      const pubRecord = pub as Record<string, unknown>;
      expect(pubRecord).not.toHaveProperty("organizationId");
      expect(pubRecord).not.toHaveProperty("createdByUserId");
      expect(pubRecord).not.toHaveProperty("studentAliasId");
      expect(pubRecord).not.toHaveProperty("revokedByUserId");
    });

    it("supports all 10 Paperless Tools (KS-06), computes SHA-256 finger signature, blocks sequential & concurrent double-sign (409 CONFLICT), and exports real commercial PDF receipt", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );
      const anonCaller = callPaperless(makeCtx(null, "10.100.3.1"));

      // Create packets across ALL 10 Paperless School Tools
      const createdPackets = [];
      for (const tool of PAPERLESS_TOOL_CATALOG_10) {
        const res = await callerA.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          gradeSectionLabel: "الصف الخامس — أ",
          toolKind: tool.kind,
          titleAr: tool.titleAr,
          approvedParentSummaryAr: tool.defaultSummaryTemplateAr,
        });
        createdPacketIds.push(res.packet.id);
        createdPackets.push(res.packet);
      }

      expect(createdPackets).toHaveLength(10);
      expect(new Set(createdPackets.map(p => p.actionToken)).size).toBe(10);
      expect(new Set(createdPackets.map(p => p.verifyCode12)).size).toBe(10);

      // HTML breakout / XSS SVG MUST be rejected before DB mutation
      const targetPacket = createdPackets[0]!;
      await expect(
        anonCaller.submitParentSignature({
          token: targetPacket.actionToken,
          signedByName: "محاولة تزوير",
          guardianRelationAr: "ولي الأمر",
          signatureSvg:
            '<svg><path d="M0 0"/></svg><div style="position:fixed;inset:0;background:red">FORGED</div><svg></svg>',
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Sign packet #1 via public finger-signature submission
      const canonicalCleanSvg = sanitizeAndValidateSignatureSvg(SAMPLE_SIGNATURE_SVG);
      const expectedHash = createHash("sha256")
        .update(canonicalCleanSvg, "utf8")
        .digest("hex");

      const signed = await anonCaller.submitParentSignature({
        token: targetPacket.actionToken,
        signedByName: "سعد بن فهد السبيعي",
        guardianRelationAr: "والد الطالب",
        signatureSvg: SAMPLE_SIGNATURE_SVG,
        guardianNoteAr: "تم الاطلاع والموافقة على الاستلام.",
      });

      expect(signed.ok).toBe(true);
      expect(signed.status).toBe("signed");
      expect(signed.signatureSvgHash).toBe(expectedHash);
      expect(signed.verifyCode12).toBe(targetPacket.verifyCode12);

      // Sequential double-sign MUST return 409 CONFLICT
      await expect(
        anonCaller.submitParentSignature({
          token: targetPacket.actionToken,
          signedByName: "محاولة توقيع ثانية",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(PAPERLESS_ALREADY_SIGNED_CODE),
      });

      // Concurrent Promise.all double-sign race on packet #2 -> EXACTLY 1 success + 1 CONFLICT
      const racePacket = createdPackets[1]!;
      const raceResults = await Promise.allSettled([
        anonCaller.submitParentSignature({
          token: racePacket.actionToken,
          signedByName: "موقّع أ",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
        anonCaller.submitParentSignature({
          token: racePacket.actionToken,
          signedByName: "موقّع ب",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
      ]);
      const fulfilled = raceResults.filter(r => r.status === "fulfilled");
      const rejected = raceResults.filter(r => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        (rejected[0] as PromiseRejectedResult).reason,
      ).toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(PAPERLESS_ALREADY_SIGNED_CODE),
      });

      // Concurrent Promise.all revoke-vs-sign race on packet #3 -> EXACTLY 1 wins, signed is never overwritten!
      const revokeRacePacket = createdPackets[2]!;
      const revokeRaceResults = await Promise.allSettled([
        callerA.revokeDisclosurePacket({
          organizationId: orgAId,
          packetId: revokeRacePacket.id,
        }),
        anonCaller.submitParentSignature({
          token: revokeRacePacket.actionToken,
          signedByName: "موقّع السباق",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
      ]);
      const revokeRaceFulfilled = revokeRaceResults.filter(
        r => r.status === "fulfilled",
      );
      const revokeRaceRejected = revokeRaceResults.filter(
        r => r.status === "rejected",
      );
      expect(revokeRaceFulfilled).toHaveLength(1);
      expect(revokeRaceRejected).toHaveLength(1);

      // Export real A4 PDF receipt (`headerMode: "commercial"`)
      const pdfExport = await callerA.exportSignedReceiptPdf({
        organizationId: orgAId,
        packetId: targetPacket.id,
      });
      const pdfBytes = Buffer.from(pdfExport.pdfBase64, "base64");
      expect(pdfExport.mimeType).toBe("application/pdf");
      expect(pdfExport.byteLength).toBeGreaterThan(5_000);
      expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(pdfExport.signatureSvgHash).toBe(expectedHash);
      expect(pdfExport.verifyCode12).toBe(targetPacket.verifyCode12);

      // Revoking an already-signed packet is rejected with 409 CONFLICT
      await expect(
        callerA.revokeDisclosurePacket({
          organizationId: orgAId,
          packetId: targetPacket.id,
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }, 30_000);

    it("revokes a pending packet cleanly and immediately blocks public access & signing", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );
      const anonCaller = callPaperless(makeCtx(null, "10.100.4.1"));

      const created = await callerA.createDisclosurePacket({
        organizationId: orgAId,
        studentAliasLabel: `STU-A-${runTag}`,
        toolKind: "bus_exit_permit",
        titleAr: "تصريح خروج من الحافلة",
        approvedParentSummaryAr:
          "تصريح مؤقت لتعديل وسيلة انصراف الطالب ليوم الثلاثاء.",
      });
      createdPacketIds.push(created.packet.id);

      const revoked = await callerA.revokeDisclosurePacket({
        organizationId: orgAId,
        packetId: created.packet.id,
      });
      expect(revoked.packet.status).toBe("revoked");

      await expect(
        anonCaller.getPublicActionPacket({ token: created.packet.actionToken }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: expect.stringContaining(PAPERLESS_PACKET_UNAVAILABLE_CODE),
      });

      await expect(
        anonCaller.submitParentSignature({
          token: created.packet.actionToken,
          signedByName: "ولي أمر",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: expect.stringContaining(PAPERLESS_PACKET_UNAVAILABLE_CODE),
      });
    });

    it("handles parent absence excuse submission & school approval/rejection workflow", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );
      const anonCaller = callPaperless(makeCtx(null, "10.100.5.1"));

      const created = await callerA.createDisclosurePacket({
        organizationId: orgAId,
        studentAliasId: aliasAId,
        studentAliasLabel: `STU-A-${runTag}`,
        toolKind: "absence_tardiness_notice",
        titleAr: "إشعار غياب صباحي",
        approvedParentSummaryAr:
          "نحيطكم علمًا بتسجيل غياب الطالب ونأمل رفع العذر النظامي عبر البوابة.",
      });
      createdPacketIds.push(created.packet.id);

      const excuse1 = await anonCaller.submitParentAbsenceExcuse({
        token: created.packet.actionToken,
        excuseCategory: "sick_with_report",
        absenceDateIso: "2026-10-18",
        guardianName: "فهد العتيبي",
        guardianNoteAr: "تغيب الطالب بسبب عذر مرضي ومرفق تقرير إجازة صحتي.",
        attachmentMeta: {
          fileName: "sehaty-leave-1448.pdf",
          mimeType: "application/pdf",
          sizeBytes: 145_200,
          referenceNo: "SH-2026-8841",
        },
      });
      expect(excuse1.ok).toBe(true);
      expect(excuse1.status).toBe("pending");

      const excuse2 = await anonCaller.submitParentAbsenceExcuse({
        token: created.packet.actionToken,
        excuseCategory: "family_emergency",
        absenceDateIso: "2026-10-19",
        guardianName: "فهد العتيبي",
        guardianNoteAr: "ظرف أسري طارئ منع الطالب من الحضور في الموعد.",
      });
      expect(excuse2.ok).toBe(true);

      const listed = await callerA.listAbsenceExcuses({
        organizationId: orgAId,
      });
      expect(listed.items.some(e => e.id === excuse1.excuseId)).toBe(true);
      expect(listed.countsByStatus.pending).toBeGreaterThanOrEqual(2);

      const approved = await callerA.reviewAbsenceExcuse({
        organizationId: orgAId,
        excuseId: excuse1.excuseId,
        decision: "approved",
        reviewNoteAr: "تم التحقق من مرجع إجازة صحتي وقبول العذر.",
      });
      expect(approved.excuse.status).toBe("approved");
      expect(approved.excuse.reviewedByUserId).toBe(userAId);
      expect(approved.excuse.reviewedAtIso).toBeTruthy();

      const rejected = await callerA.reviewAbsenceExcuse({
        organizationId: orgAId,
        excuseId: excuse2.excuseId,
        decision: "rejected",
        reviewNoteAr: "يرجى إرفاق مستند مؤيد للعذر.",
      });
      expect(rejected.excuse.status).toBe("rejected");
    });

    it("enforces rate limits on public read, sign & absence excuse endpoints", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );
      const created = await callerA.createDisclosurePacket({
        organizationId: orgAId,
        studentAliasLabel: `STU-A-${runTag}`,
        toolKind: "parent_pledge",
        titleAr: "تعهد متابعة دراسية",
        approvedParentSummaryAr: "أتعهد بمتابعة انتظام الطالب الدراسي يوميًا.",
      });
      createdPacketIds.push(created.packet.id);

      resetPaperlessRateLimitersForTests({
        readMaxIp: 2,
        readMaxToken: 2,
        signMaxIp: 1,
        signMaxToken: 1,
        excuseMaxIp: 1,
        excuseMaxToken: 1,
      });

      const anonCaller = callPaperless(makeCtx(null, "10.100.6.99"));
      await anonCaller.getPublicActionPacket({ token: created.packet.actionToken });
      await anonCaller.getPublicActionPacket({ token: created.packet.actionToken });
      await expect(
        anonCaller.getPublicActionPacket({ token: created.packet.actionToken }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });

      await anonCaller.submitParentAbsenceExcuse({
        token: created.packet.actionToken,
        excuseCategory: "official_appointment",
        absenceDateIso: "2026-10-20",
        guardianName: "وليد الشمري",
        guardianNoteAr: "موعد مراجعة جهة رسمية معتمد.",
      });
      await expect(
        anonCaller.submitParentAbsenceExcuse({
          token: created.packet.actionToken,
          excuseCategory: "other",
          absenceDateIso: "2026-10-21",
          guardianName: "وليد الشمري",
          guardianNoteAr: "طلب ثانٍ يفترض رفضه بسبب حد التكرار.",
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });

      await anonCaller.submitParentSignature({
        token: created.packet.actionToken,
        signedByName: "وليد الشمري",
        guardianRelationAr: "ولي الأمر",
        signatureSvg: SAMPLE_SIGNATURE_SVG,
      });
      await expect(
        anonCaller.submitParentSignature({
          token: created.packet.actionToken,
          signedByName: "وليد الشمري",
          guardianRelationAr: "ولي الأمر",
          signatureSvg: SAMPLE_SIGNATURE_SVG,
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    });

    it("enforces strict active membership & cross-org IDOR isolation across all mutations and queries", async () => {
      const callerA = callPaperless(
        makeCtx({ id: userAId, name: "أ. محمد القحطاني" }),
      );
      const callerB = callPaperless(
        makeCtx({ id: userBId, name: "أ. خالد الحربي" }),
      );
      const callerSuspended = callPaperless(
        makeCtx({ id: suspendedUserId, name: "أ. مستخدم موقوف" }),
      );

      // Suspended member cannot create or list packets in Org A
      await expect(
        callerSuspended.createDisclosurePacket({
          organizationId: orgAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "parent_pledge",
          titleAr: "محاولة عضو موقوف",
          approvedParentSummaryAr: "محاولة إنشاء حزمة من عضو غير نشط.",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerSuspended.listDisclosurePackets({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Org B cannot specify Org A's organizationId (FORBIDDEN)
      await expect(
        callerB.listDisclosurePackets({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Org B cannot reference Org A's studentAliasId (NOT_FOUND)
      await expect(
        callerB.createDisclosurePacket({
          organizationId: orgBId,
          studentAliasId: aliasAId,
          studentAliasLabel: `STU-A-${runTag}`,
          toolKind: "textbook_custody",
          titleAr: "محاولة ربط طالب من مدرسة أخرى",
          approvedParentSummaryAr: "محاولة استخدام رمز طالب تابع لمدرسة أخرى.",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Create packet + excuse in Org A
      const pktA = await callerA.createDisclosurePacket({
        organizationId: orgAId,
        studentAliasId: aliasAId,
        studentAliasLabel: `STU-A-${runTag}`,
        toolKind: "certificate_handover",
        titleAr: "تسليم إشعار درجات",
        approvedParentSummaryAr: "إقرار استلام إشعار الدرجات النهائي للفصل.",
      });
      createdPacketIds.push(pktA.packet.id);

      const anonCaller = callPaperless(makeCtx(null, "10.100.7.1"));
      const excA = await anonCaller.submitParentAbsenceExcuse({
        token: pktA.packet.actionToken,
        excuseCategory: "other",
        absenceDateIso: "2026-10-22",
        guardianName: "سالم الدوسري",
        guardianNoteAr: "عذر ظرف شخصي طارئ.",
      });

      // Org B cannot revoke, export PDF, or review Org A's records
      await expect(
        callerB.revokeDisclosurePacket({
          organizationId: orgBId,
          packetId: pktA.packet.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.exportSignedReceiptPdf({
          organizationId: orgBId,
          packetId: pktA.packet.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.reviewAbsenceExcuse({
          organizationId: orgBId,
          excuseId: excA.excuseId,
          decision: "approved",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Org B lists return zero items from Org A
      const listB = await callerB.listDisclosurePackets({
        organizationId: orgBId,
      });
      expect(listB.items.every(i => i.organizationId === orgBId)).toBe(true);
      expect(listB.items.some(i => i.id === pktA.packet.id)).toBe(false);

      const excusesB = await callerB.listAbsenceExcuses({
        organizationId: orgBId,
      });
      expect(excusesB.items.some(e => e.id === excA.excuseId)).toBe(false);
    });
  },
);
