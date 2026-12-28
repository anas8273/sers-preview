import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STAFF_POLL_CLOSED_CODE,
  STAFF_POLL_DUPLICATE_VOTE_CODE,
  buildDefaultBellPeriods,
  computeSaudiCityPrayerTimes,
  type PublicKioskSnapshot,
  type PublicStaffPollView,
} from "@shared/sch-timing-contracts";
import {
  KIOSK_OFFLINE_DB_NAME,
  KIOSK_OFFLINE_STORE_NAME,
  clearKioskOfflineSnapshot,
  computeKioskClockState,
  formatCountdownMMSS,
  formatElapsedTimer,
  hashStaffVoterIdentifier,
  loadKioskOfflineSnapshot,
  playOfflineBellChime,
  saveKioskOfflineSnapshot,
  shouldTriggerBellChime,
} from "./kiosk-offline-engine";
import { KioskDisplayView } from "../../pages/KioskDisplayPage";
import {
  PublicStaffVoteView,
  extractStaffVoteErrorState,
} from "../../pages/PublicStaffVotePage";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import { shouldHideWorkspaceShell } from "../WorkspaceShell";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const OWNED_UI_FILES = [
  "client/src/components/timing/kiosk-offline-engine.ts",
  "client/src/pages/KioskDisplayPage.tsx",
  "client/src/pages/PublicStaffVotePage.tsx",
] as const;

function buildSampleSnapshot(
  overrides: Partial<PublicKioskSnapshot> = {},
): PublicKioskSnapshot {
  const periods = buildDefaultBellPeriods("winter", "primary");
  const adhan = computeSaudiCityPrayerTimes("riyadh", "2026-12-28");
  return {
    token: "kiosk-demo-token-2026",
    schoolNameAr: "مجمع الدرعية التعليمي النموذجي",
    displayNameAr: "شاشة غرفة المعلمين الرئيسية",
    dateIso: "2026-12-28",
    syncedAtIso: "2026-12-28T04:15:00.000Z", // 07:15 Riyadh
    complexStagesEnabled: ["primary", "intermediate", "secondary"],
    bellProfile: {
      nameAr: "التوقيت الشتوي المعتمد",
      mode: "winter",
      stageKey: "primary",
      cityId: "riyadh",
      periods,
    },
    adhan,
    waitingBoard: [
      {
        periodIndex: 2,
        classLabel: "4/أ",
        subjectName: "الرياضيات",
        assignedTeacherName: "أ. عبدالله الحربي",
        absentTeacherName: "أ. خالد الدوسري",
        escalationTier: "tier1_free_teacher",
        status: "accepted",
      },
      {
        periodIndex: 3,
        classLabel: "6/ب",
        subjectName: "العلوم",
        assignedTeacherName: "أ. فهد العتيبي",
        absentTeacherName: "أ. سعد القحطاني",
        escalationTier: "tier2_activity_admin_backup",
        status: "reassigned_after_exit",
      },
    ],
    todayDuties: [
      {
        dutyKind: "morning_arrival",
        dutyKindLabelAr: "المناوبة الصباحية (الاصطفاف)",
        staffName: "أ. ناصر الشهري",
        zoneLabelAr: "البوابة الشمالية",
      },
      {
        dutyKind: "recess_supervision",
        dutyKindLabelAr: "إشراف الفسحة",
        staffName: "أ. سلطان المطيري",
        zoneLabelAr: "الساحة الوسطى",
      },
    ],
    tickerMessagesAr: [
      "تذكير: اجتماع لجنة التحصيل الدراسي الساعة 10:15 في قاعة المصادر.",
      "شكراً للمعلمين الملتزمين بتوثيق حصص الانتظار في الموعد المحدد.",
    ],
    activeEmergencyDrill: null,
    ...overrides,
  };
}

function buildSamplePoll(
  overrides: Partial<PublicStaffPollView> = {},
): PublicStaffPollView {
  return {
    pollId: 91,
    token: "staff-poll-token-1448",
    schoolNameAr: "مدرسة الملك سلمان الثانوية",
    titleAr: "التصويت على موعد حصة النشاط الأسبوعي للفصل الثاني",
    descriptionAr:
      "يُرجى اختيار التوقيت الأنسب لحصة النشاط المدرسي ليُعتمد في خطة الفصل المجمّعة.",
    category: "term_plan",
    status: "open",
    closesAtIso: "2027-01-05T12:00:00.000Z",
    totalVotes: 24,
    options: [
      {
        id: "opt_tue_p4",
        labelAr: "الثلاثاء — الحصة الرابعة",
        descriptionAr: "مناسب لمختبرات المسارات والأندية الطلابية",
        voteCount: 15,
        percent: 62.5,
      },
      {
        id: "opt_wed_p5",
        labelAr: "الأربعاء — الحصة الخامسة",
        descriptionAr: "قبل صلاة الظهر مباشرة",
        voteCount: 9,
        percent: 37.5,
      },
    ],
    ...overrides,
  };
}

afterEach(async () => {
  await clearKioskOfflineSnapshot();
  vi.restoreAllMocks();
});

describe("v8.1-S9 KIOSK-OFFLINE-ENGINE — Offline Bell, Countdown, Adhan & Chime De-dup", () => {
  const winterProfile = {
    nameAr: "التوقيت الشتوي",
    mode: "winter" as const,
    stageKey: "primary" as const,
    periods: buildDefaultBellPeriods("winter", "primary"),
  };
  const riyadhAdhan = computeSaudiCityPrayerTimes("riyadh", "2026-12-28");

  it("computes exact pre-school, assembly, active period, break, Adhan prayer, and dismissed transitions with MM:SS countdown", () => {
    // 1. Pre-school: 06:20:00 Riyadh (25 minutes before 06:45 assembly)
    const pre = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T06:20:00+03:00"),
    );
    expect(pre.phase).toBe("pre_school");
    expect(pre.countdownMMSS).toBe("25:00");
    expect(pre.nextEvent?.labelAr).toBe("الاصطفاف الصباحي");

    // 2. Assembly: 06:45:00 Riyadh (15m until 07:00)
    const assembly = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T06:45:00+03:00"),
    );
    expect(assembly.phase).toBe("assembly");
    expect(assembly.countdownMMSS).toBe("15:00");

    // 3. Period 1: 07:15:00 Riyadh (07:00–07:45 -> 30:00 remaining)
    const period1 = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T07:15:00+03:00"),
    );
    expect(period1.phase).toBe("period");
    expect(period1.currentEvent?.labelAr).toBe("الحصة الأولى");
    expect(period1.countdownMMSS).toBe("30:00");
    expect(period1.progressPercent).toBe(33);

    // 4. Break after Period 3: 09:20:00 Riyadh (09:15–09:40 -> 20:00 remaining)
    const recess = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T09:20:00+03:00"),
    );
    expect(recess.phase).toBe("break");
    expect(recess.currentEvent?.labelAr).toBe("الفسحة المدرسية");
    expect(recess.countdownMMSS).toBe("20:00");

    // 5. Exact Riyadh Dhuhr Adhan time triggers prayer phase & adhan chime kind
    const adhanState = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date(`2026-12-28T${riyadhAdhan.dhuhrTime}:00+03:00`),
    );
    expect(adhanState.phase).toBe("prayer");
    expect(adhanState.activeAdhanAlert?.isNow).toBe(true);
    expect(adhanState.activeAdhanAlert?.cityNameAr).toBe("الرياض");
    expect(adhanState.boundaryChimeKind).toBe("adhan");

    // 6. After last bell -> dismissed
    const dismissed = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T14:05:00+03:00"),
    );
    expect(dismissed.phase).toBe("dismissed");
    expect(dismissed.countdownMMSS).toBe("00:00");
    expect(formatCountdownMMSS(125)).toBe("02:05");
    expect(formatElapsedTimer(3665)).toBe("01:01:05");
  });

  it("triggers bell, Adhan, and evacuation chimes EXACTLY ONCE per boundary and respects mute", () => {
    const fired = new Set<string>();
    const sBefore = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T06:59:59+03:00"),
    );
    const sAtP1 = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T07:00:00+03:00"),
    );
    const sNextSec = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T07:00:01+03:00"),
    );

    // Transition into Period 1 -> triggers exactly once
    const first = shouldTriggerBellChime(sBefore, sAtP1, fired);
    expect(first.trigger).toBe(true);
    expect(first.kind).toBe("period");

    // Subsequent tick in same Period 1 -> deduplicated
    const dup = shouldTriggerBellChime(sAtP1, sNextSec, fired);
    expect(dup.trigger).toBe(false);

    // Adhan boundary -> triggers "adhan" once
    const sAdhan = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date(`2026-12-28T${riyadhAdhan.dhuhrTime}:00+03:00`),
    );
    const adhanFirst = shouldTriggerBellChime(sNextSec, sAdhan, fired);
    expect(adhanFirst.trigger).toBe(true);
    expect(adhanFirst.kind).toBe("adhan");
    expect(shouldTriggerBellChime(sAdhan, sAdhan, fired).trigger).toBe(false);

    // Evacuation override -> triggers "evacuation" once and deduplicates
    const evacFirst = shouldTriggerBellChime(sAdhan, sAdhan, fired, {
      isEvacuationActive: true,
      evacuationKey: "evac-drill-7",
    });
    expect(evacFirst.trigger).toBe(true);
    expect(evacFirst.kind).toBe("evacuation");
    expect(
      shouldTriggerBellChime(sAdhan, sAdhan, fired, {
        isEvacuationActive: true,
        evacuationKey: "evac-drill-7",
      }).trigger,
    ).toBe(false);

    // Muted state suppresses any new boundary
    const sBreak = computeKioskClockState(
      winterProfile,
      riyadhAdhan,
      new Date("2026-12-28T09:15:00+03:00"),
    );
    expect(
      shouldTriggerBellChime(sNextSec, sBreak, fired, { isMuted: true }).trigger,
    ).toBe(false);
  });

  it("executes playOfflineBellChime safely as a no-op in SSR/headless Node", () => {
    expect(playOfflineBellChime("period")).toBe(false);
    expect(playOfflineBellChime("adhan")).toBe(false);
    expect(playOfflineBellChime("evacuation")).toBe(false);
  });

  it("saves and reloads kiosk snapshots seamlessly via IndexedDB (sers-kiosk-offline-v1) and memory fallback when offline (LOG-15)", async () => {
    const snap = buildSampleSnapshot();

    // 1. SSR / Node memory fallback
    const saved = await saveKioskOfflineSnapshot(snap.token, snap);
    expect(saved.token).toBe(snap.token);
    expect(saved.snapshot.schoolNameAr).toBe(snap.schoolNameAr);

    const reloaded = await loadKioskOfflineSnapshot(snap.token);
    expect(reloaded).not.toBeNull();
    expect(reloaded?.snapshot.waitingBoard).toHaveLength(2);
    expect(reloaded?.snapshot.adhan.cityNameAr).toBe("الرياض");

    // 2. Simulated browser IndexedDB (`sers-kiosk-offline-v1`)
    const fakeStore = new Map<string, unknown>();
    let openedDbName = "";
    let createdStoreName = "";

    const fakeIndexedDb = {
      open: (name: string) => {
        openedDbName = name;
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => false },
          createObjectStore: (storeName: string) => {
            createdStoreName = storeName;
            return {};
          },
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: { token: string }) => {
                  fakeStore.set(val.token, val);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {
                    result: fakeStore.get(key),
                  };
                  queueMicrotask(() => {
                    (getReq.onsuccess as (() => void) | undefined)?.();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  fakeStore.delete(key);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
                clear: () => {
                  fakeStore.clear();
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
              }),
            };
            return tx;
          },
          close: () => {},
        };
        req.result = db;
        queueMicrotask(() => {
          (req.onupgradeneeded as (() => void) | undefined)?.();
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };

    const originalIdb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = fakeIndexedDb;
    try {
      await saveKioskOfflineSnapshot("kiosk-idb-token", {
        ...snap,
        token: "kiosk-idb-token",
      });
      expect(openedDbName).toBe(KIOSK_OFFLINE_DB_NAME);
      expect(createdStoreName).toBe(KIOSK_OFFLINE_STORE_NAME);

      const loadedFromIdb = await loadKioskOfflineSnapshot("kiosk-idb-token");
      expect(loadedFromIdb?.snapshot.token).toBe("kiosk-idb-token");
      expect(loadedFromIdb?.snapshot.bellProfile.mode).toBe("winter");
    } finally {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = originalIdb;
    }
  });

  it("hashes staff voter identifiers deterministically with Arabic/Western digit normalization without exposing raw PII", async () => {
    const hWestern = await hashStaffVoterIdentifier(" 10452 ", "poll-abc");
    const hArabic = await hashStaffVoterIdentifier("١٠٤٥٢", "poll-abc");
    const hOtherPoll = await hashStaffVoterIdentifier("10452", "poll-xyz");

    expect(hWestern).toBe(hArabic);
    expect(hWestern).toMatch(/^[a-f0-9]{64}$/);
    expect(hWestern).not.toContain("10452");
    expect(hWestern).not.toBe(hOtherPoll);
  });
});

describe("v8.1-S9 KIOSK & STAFF VOTE SSR — 3-Stage Complex, Offline Mode, SAFE-DRILL & C-06 Poll", () => {
  it("renders KioskDisplayView in 3-stage Complex Mode + Offline IndexedDB badge + Waiting Board + City Adhan", () => {
    const snapshot = buildSampleSnapshot();
    const html = renderToStaticMarkup(
      createElement(KioskDisplayView, {
        snapshot,
        nowMs: Date.parse("2026-12-28T07:15:00+03:00"),
        isOfflineCache: true,
        offlineSavedAtIso: "2026-12-28T04:10:00.000Z",
        numeralMode: "arabic_indic",
      }),
    );

    expect(html).toContain('dir="rtl"');
    expect(html).toContain("مجمع الدرعية التعليمي النموذجي");
    expect(html).toContain("وضع العمل المحلي بلا إنترنت");
    expect(html).toContain("وضع المجمع المدرسي");
    expect(html).toContain("المرحلة الابتدائية");
    expect(html).toContain("المرحلة المتوسطة");
    expect(html).toContain("المرحلة الثانوية");
    expect(html).toContain("جدول الانتظار اليومي");
    expect(html).toContain("أ. عبدالله الحربي");
    expect(html).toContain("مواقيت الأذان — مدينة الرياض");
    expect(html).toContain("إيقاف الشريط");
    expect(html).toContain("٠٧:١٥:٠٠");
    expect(html).toContain("٣٠:٠٠");
  });

  it("renders full-screen high-contrast SAFE-DRILL Emergency Evacuation Override + live elapsed timer + assembly instructions", () => {
    const snapshot = buildSampleSnapshot({
      activeEmergencyDrill: {
        drillId: 404,
        drillType: "fire_evacuation",
        drillTypeLabelAr: "إخلاء حريق فرضي",
        assemblyPointAr: "الساحة الشرقية الكبرى — بوابة 2",
        instructionsAr:
          "اصطفاف الطلبة بهدوء دون تدافع، وإغلاق النوافذ، ومرافقة كل معلم لفصله حتى نقطة التجمع.",
        startedAtIso: "2026-12-28T08:00:00+03:00",
      },
    });

    const html = renderToStaticMarkup(
      createElement(KioskDisplayView, {
        snapshot,
        nowMs: Date.parse("2026-12-28T08:01:45+03:00"), // 01:45 elapsed
        numeralMode: "western",
      }),
    );

    expect(html).toContain('data-kiosk-emergency="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("SAFE-DRILL");
    expect(html).toContain("إخلاء حريق فرضي");
    expect(html).toContain("الساحة الشرقية الكبرى — بوابة 2");
    expect(html).toContain("اصطفاف الطلبة بهدوء");
    expect(html).toContain("01:45");
  });

  it("renders /p/staff-vote/:token SSR form with accessible radios, privacy SHA-256 notice, and live tally chart", () => {
    const poll = buildSamplePoll();
    const html = renderToStaticMarkup(
      createElement(PublicStaffVoteView, {
        poll,
        selectedOptionId: "opt_tue_p4",
        onSelectOption: () => {},
        voterIdentifier: "",
        onVoterIdentifierChange: () => {},
        noteAr: "",
        onNoteArChange: () => {},
        onSubmitVote: () => {},
        numeralMode: "arabic_indic",
      }),
    );

    expect(html).toContain('dir="rtl"');
    expect(html).toContain("التصويت على موعد حصة النشاط الأسبوعي للفصل الثاني");
    expect(html).toContain('type="radio"');
    expect(html).toContain("الثلاثاء — الحصة الرابعة");
    expect(html).toContain("SHA-256");
    expect(html).toContain('data-testid="poll-tally-chart"');
    expect(html).toContain("نتائج التصويت الحية");
    expect(html).toContain("تأكيد وإرسال الصوت");
  });

  it("classifies 409 duplicate votes and closed polls cleanly and renders duplicate-vote & confirmation banners in SSR", () => {
    const dupErr = extractStaffVoteErrorState({
      message: `${STAFF_POLL_DUPLICATE_VOTE_CODE}: duplicate`,
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(dupErr.kind).toBe("duplicate");
    expect(dupErr.messageAr).toContain("مسبقاً");

    const closedErr = extractStaffVoteErrorState({
      message: STAFF_POLL_CLOSED_CODE,
    });
    expect(closedErr.kind).toBe("closed");

    const poll = buildSamplePoll();
    const dupHtml = renderToStaticMarkup(
      createElement(PublicStaffVoteView, {
        poll,
        selectedOptionId: "opt_tue_p4",
        onSelectOption: () => {},
        voterIdentifier: "10452",
        onVoterIdentifierChange: () => {},
        noteAr: "",
        onNoteArChange: () => {},
        onSubmitVote: () => {},
        errorState: dupErr,
      }),
    );
    expect(dupHtml).toContain('data-testid="vote-duplicate-alert"');
    expect(dupHtml).toContain("تنبيه منع تكرار التصويت");
    expect(dupHtml).toContain('data-testid="poll-tally-chart"');

    const confirmedHtml = renderToStaticMarkup(
      createElement(PublicStaffVoteView, {
        poll,
        selectedOptionId: "opt_tue_p4",
        onSelectOption: () => {},
        voterIdentifier: "",
        onVoterIdentifierChange: () => {},
        noteAr: "",
        onNoteArChange: () => {},
        onSubmitVote: () => {},
        submittedOptionLabelAr: "الثلاثاء — الحصة الرابعة",
      }),
    );
    expect(confirmedHtml).toContain('data-testid="vote-confirmation-banner"');
    expect(confirmedHtml).toContain("تم استلام صوتك وتوثيقه بنجاح");
    expect(confirmedHtml).not.toContain("تأكيد وإرسال الصوت");
  });

  it("synthesizes offline period, Adhan, and evacuation WebAudio chimes without external audio files when AudioContext is available", () => {
    const startedOscillators: Array<{ type: string; freq: number }> = [];
    class MockAudioContext {
      state = "running";
      currentTime = 1.0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator() {
        const entry = { type: "sine", freq: 0 };
        return {
          get type() {
            return entry.type;
          },
          set type(val: string) {
            entry.type = val;
          },
          frequency: {
            setValueAtTime: (f: number) => {
              entry.freq = f;
            },
          },
          connect: () => {},
          start: () => {
            startedOscillators.push({ ...entry });
          },
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
    }

    const originalWindow = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window?: unknown }).window = {
      AudioContext: MockAudioContext,
    };
    try {
      expect(playOfflineBellChime("period")).toBe(true);
      expect(playOfflineBellChime("adhan")).toBe(true);
      expect(playOfflineBellChime("evacuation")).toBe(true);
      // period (8 notes) + adhan (4 notes) + evacuation (6 notes) = 18 synthesized notes
      expect(startedOscillators.length).toBeGreaterThanOrEqual(18);
    } finally {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
  });

  it("keeps /kiosk/:token and /p/staff-vote/:token strictly PUBLIC with WorkspaceShell chrome hidden", () => {
    expect(isPrivateWorkspacePath("/kiosk/abc12345")).toBe(false);
    expect(isPrivateWorkspacePath("/p/staff-vote/poll12345")).toBe(false);
    expect(shouldHideWorkspaceShell("/kiosk/abc12345")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/staff-vote/poll12345")).toBe(true);
  });

  it("enforces all locked SERS hygiene guardrails across owned Kiosk & Staff Vote files", () => {
    for (const relPath of OWNED_UI_FILES) {
      const src = readRepo(relPath);
      expect(src, `${relPath} must not reference deprecated competitor names`).not.toMatch(
        /إبلاس|إي\s*بلس/u,
      );
      expect(src, `${relPath} must not use deprecated school title`).not.toMatch(
        /قائد\s*مدرسة|قائدة\s*مدرسة/u,
      );
      expect(src, `${relPath} must not use raw localStorage or sessionStorage`).not.toMatch(
        /\b(?:localStorage|sessionStorage)\b/,
      );
      expect(src, `${relPath} must not use raw browser dialogs`).not.toMatch(
        /\bwindow\.(?:alert|confirm|prompt)\s*\(/,
      );
      expect(src, `${relPath} must not load external audio MP3/WAV CDN URLs`).not.toMatch(
        /https?:\/\/[^\s"'`]+\.(?:mp3|wav|ogg|m4a)/i,
      );
      expect(src, `${relPath} must not contain glued Arabic و + Latin acronym`).not.toMatch(
        /و(?:QR|PDF|CSV|DOCX|XLSX|PPTX|Word|Excel)/u,
      );
    }
  });
});
