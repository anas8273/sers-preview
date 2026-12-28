/**
 * SERS v8.2-S14 — SERS-PLAY Interactive Learning, PhET, QR Whiteboard (C-04),
 * Family/Student Portals & Sovereign Platform Infrastructure Studio (`/teaching/play`)
 *
 * 6 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. الألعاب الـ 6 و SERS-Cards (تفاعلي + PPTX + D007)
 *   2. تحدي نافس (KS-15) والكتاب التفاعلي (Flipbook)
 *   3. سبورة الفصل بـ QR بلا دخول (C-04)
 *   4. معامل PhET التفاعلية
 *   5. بوابات الأسرة والطالب (/p/family و /p/student)
 *   6. مفتاح Gemini (BYOG) والتخزين السيادي S3 وطابور PDF
 *
 * Wired strictly to `trpc.sersPlay.*` and `trpc.platformInfra.*` with strongly-typed
 * DTO projections (zero unsafe record casts), Diriyah Emerald/Gold dark-mode friendly UI,
 * `١٢٣ ⇄ 123` toggle, and mobile-safe `pt-16 lg:pt-6` + `flex-col md:flex-row`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  BookOpen,
  Building2,
  FlaskConical,
  Gamepad2,
  HeartHandshake,
  KeyRound,
  QrCode,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { PHET_SIMULATIONS_CATALOG } from "@shared/sers-play-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { AnimatedHeadlineSvg } from "@/components/sers-play/AnimatedHeadlineSvg";
import {
  PlayableMiniGamesTab,
  type SavedSersPlayDeckView,
} from "@/components/sers-play/PlayableMiniGamesTab";
import { NafisFlipbookTab } from "@/components/sers-play/NafisFlipbookTab";
import {
  ClassroomWhiteboardTab,
  type TeacherWhiteboardView,
} from "@/components/sers-play/ClassroomWhiteboardTab";
import { PhetLabsTab } from "@/components/sers-play/PhetLabsTab";
import {
  FamilyStudentPortalsTab,
  type PortalStudentAliasOptionView,
  type PortalTokenRecordView,
} from "@/components/sers-play/FamilyStudentPortalsTab";
import { PlatformInfraByogTab } from "@/components/sers-play/PlatformInfraByogTab";
import {
  extractSersPlayError,
  formatS14Number,
  formatS14Text,
  triggerS14Base64Download,
} from "@/components/sers-play/sers-play-formatters";

export type SersPlayTabId =
  | "games-cards"
  | "nafis-flipbook"
  | "whiteboard-qr"
  | "phet-labs"
  | "family-student-portals"
  | "infra-byog";

export interface SersPlayTabDef {
  readonly id: SersPlayTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const SERS_PLAY_TABS: readonly SersPlayTabDef[] = [
  {
    id: "games-cards",
    labelAr: "الألعاب الـ 6 و SERS-Cards (PPTX + D007)",
    icon: Gamepad2,
  },
  {
    id: "nafis-flipbook",
    labelAr: "تحدي نافس (KS-15) والكتاب التفاعلي",
    icon: BookOpen,
  },
  {
    id: "whiteboard-qr",
    labelAr: "سبورة الفصل بـ QR بلا دخول (C-04)",
    icon: QrCode,
  },
  {
    id: "phet-labs",
    labelAr: "معامل PhET التفاعلية",
    icon: FlaskConical,
  },
  {
    id: "family-student-portals",
    labelAr: "بوابات الأسرة والطالب",
    icon: HeartHandshake,
  },
  {
    id: "infra-byog",
    labelAr: "مفتاح Gemini و S3 وطابور PDF",
    icon: KeyRound,
  },
] as const;

function readInitialSersPlayTab(): SersPlayTabId {
  if (typeof window === "undefined") return "games-cards";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "games-cards" ||
    tab === "nafis-flipbook" ||
    tab === "whiteboard-qr" ||
    tab === "phet-labs" ||
    tab === "family-student-portals" ||
    tab === "infra-byog"
  ) {
    return tab;
  }
  return "games-cards";
}

export default function SersPlayStudioPage() {
  const [activeTab, setActiveTab] = useState<SersPlayTabId>(readInitialSersPlayTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [byogScopeType, setByogScopeType] = useState<"user" | "organization">("user");
  const [infraErrorMessage, setInfraErrorMessage] = useState<string | null>(null);

  const [deletingDeckId, setDeletingDeckId] = useState<number | null>(null);
  const [exportingDeckId, setExportingDeckId] = useState<number | null>(null);
  const [linkingD007DeckId, setLinkingD007DeckId] = useState<number | null>(null);
  const [togglingBoardId, setTogglingBoardId] = useState<number | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title =
      "استوديو الألعاب التعليمية SERS-PLAY ومعامل PhET وسبورة QR وبوابات الأسرة | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة";
  const hasOrg = Boolean(activeOrgId);

  // ── Strictly-Typed tRPC Queries (`trpc.sersPlay.*` & `trpc.platformInfra.*`) ──
  const decksQuery = trpc.sersPlay.decks.list.useQuery(
    { organizationId: activeOrgId ?? 1 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const whiteboardsQuery = trpc.sersPlay.whiteboard.list.useQuery(
    { organizationId: activeOrgId ?? 1 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const phetQuery = trpc.sersPlay.phet.listSimulations.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const portalsQuery = trpc.sersPlay.portals.listTokens.useQuery(
    { organizationId: activeOrgId ?? 1 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const storageStatusQuery = trpc.platformInfra.storage.getStatus.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const pdfQueueStatsQuery = trpc.platformInfra.pdfQueue.getStats.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const byogStatusQuery = trpc.platformInfra.byog.getStatus.useQuery(
    {
      scopeType: byogScopeType,
      organizationId: byogScopeType === "organization" ? activeOrgId : undefined,
    },
    { retry: false, refetchOnWindowFocus: false },
  );

  // ── Strictly-Typed tRPC Mutations ──
  const saveDeckMut = trpc.sersPlay.decks.save.useMutation();
  const deleteDeckMut = trpc.sersPlay.decks.delete.useMutation();
  const exportPptxMut = trpc.sersPlay.decks.exportDualPptx.useMutation();
  const linkD007Mut = trpc.sersPlay.decks.linkEvidenceD007.useMutation();

  const createBoardMut = trpc.sersPlay.whiteboard.create.useMutation();
  const toggleLockMut = trpc.sersPlay.whiteboard.toggleLock.useMutation();

  const createPortalTokenMut = trpc.sersPlay.portals.createToken.useMutation();
  const revokePortalTokenMut = trpc.sersPlay.portals.revokeToken.useMutation();

  const saveByogMut = trpc.platformInfra.byog.saveKey.useMutation();
  const revokeByogMut = trpc.platformInfra.byog.revokeKey.useMutation();

  // ── Strongly-Typed View Projections (ZERO unknown-as-Record casts!) ──
  const savedDecks: SavedSersPlayDeckView[] = useMemo(() => {
    const rows = decksQuery.data?.decks ?? [];
    return rows.map((d) => ({
      id: d.id,
      organizationId: d.organizationId,
      titleAr: d.titleAr,
      subjectAr: d.subjectAr,
      gradeAr: d.gradeAr,
      gameKind: d.gameKind,
      descriptionAr: d.descriptionAr,
      payload: d.payload,
      linkedEvidenceId: d.linkedWorkItemId,
      updatedAtIso: d.updatedAtIso,
    }));
  }, [decksQuery.data]);

  const whiteboards: TeacherWhiteboardView[] = useMemo(() => {
    const rows = whiteboardsQuery.data?.whiteboards ?? [];
    return rows.map((b) => ({
      id: b.id,
      organizationId: b.organizationId,
      joinToken: b.joinToken,
      publicPath: b.publicPath,
      titleAr: b.titleAr,
      promptAr: b.promptAr,
      subjectAr: b.subjectAr,
      gradeAr: b.gradeAr,
      isLocked: b.isLocked,
      maxCards: b.maxCards,
      cards: b.cards,
      createdAtIso: b.createdAtIso,
    }));
  }, [whiteboardsQuery.data]);

  const portalTokens: PortalTokenRecordView[] = useMemo(() => {
    const rows = portalsQuery.data?.tokens ?? [];
    return rows.map((t) => ({
      id: t.id,
      token: t.token,
      publicPath: t.publicPath,
      portalKind: t.portalKind,
      studentAliasId: t.studentAliasId,
      studentAliasCode: t.studentAliasCode,
      labelAr: t.labelAr,
      isRevoked: t.isRevoked,
      accessCount: t.accessCount,
      expiresAtIso: t.expiresAtIso,
      createdAtIso: t.createdAtIso,
    }));
  }, [portalsQuery.data]);

  const studentAliases: PortalStudentAliasOptionView[] = useMemo(() => {
    const rows = portalsQuery.data?.studentAliases ?? [];
    return rows.map((s) => ({
      id: s.id,
      aliasCode: s.aliasCode,
      gradeAr: s.grade,
      sectionAr: s.section,
    }));
  }, [portalsQuery.data]);

  const phetSimulations = phetQuery.data?.simulations ?? PHET_SIMULATIONS_CATALOG;

  // ── Keyboard-Accessible RTL Tab Navigation ──
  const selectTabWithScroll = (index: number) => {
    const tab = SERS_PLAY_TABS[index];
    if (!tab) return;
    setActiveTab(tab.id);
    const btn = tabButtonRefs.current[index];
    if (btn && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const total = SERS_PLAY_TABS.length;
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = (idx + 1) % total;
    else if (e.key === "ArrowRight") nextIdx = (idx - 1 + total) % total;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = total - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      selectTabWithScroll(nextIdx);
      tabButtonRefs.current[nextIdx]?.focus();
    }
  };

  // ── Handlers ──
  const handleSaveDeck = async (input: {
    deckId?: number;
    titleAr: string;
    subjectAr: string;
    gradeAr: string;
    gameKind: SavedSersPlayDeckView["gameKind"];
    descriptionAr?: string;
    payload: SavedSersPlayDeckView["payload"];
  }): Promise<number | null> => {
    if (!activeOrgId) return null;
    try {
      const res = await saveDeckMut.mutateAsync({
        organizationId: activeOrgId,
        deckId: input.deckId,
        titleAr: input.titleAr,
        subjectAr: input.subjectAr,
        gradeAr: input.gradeAr,
        gameKind: input.gameKind,
        descriptionAr: input.descriptionAr,
        payload: input.payload,
      });
      await decksQuery.refetch();
      toast.success("تم حفظ حقيبة SERS-PLAY بنجاح.");
      return res.deck.id;
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
      return null;
    }
  };

  const handleDeleteDeck = async (deckId: number) => {
    if (!activeOrgId) return;
    setDeletingDeckId(deckId);
    try {
      await deleteDeckMut.mutateAsync({ organizationId: activeOrgId, deckId });
      await decksQuery.refetch();
      toast.success("تم حذف الحقيبة من مكتبة المدرسة.");
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    } finally {
      setDeletingDeckId(null);
    }
  };

  const handleExportDualPptx = async (
    deckId: number,
    orientation: "landscape" | "portrait",
    includeTeacherNotesSlide: boolean,
  ) => {
    if (!activeOrgId) return;
    setExportingDeckId(deckId);
    try {
      const res = await exportPptxMut.mutateAsync({
        organizationId: activeOrgId,
        deckId,
        orientation,
        includeTeacherNotesSlide,
      });
      triggerS14Base64Download(res.base64, res.filename, res.mimeType);
      toast.success(
        `تم تنزيل العرض المزدوج (${formatS14Number(res.slideCount, numeralMode)} شرائح).`,
      );
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    } finally {
      setExportingDeckId(null);
    }
  };

  const handleLinkEvidenceD007 = async (input: {
    deckId: number;
    participatingStudentsCount?: number;
    classroomSummaryAr?: string;
  }) => {
    if (!activeOrgId) return;
    setLinkingD007DeckId(input.deckId);
    try {
      const res = await linkD007Mut.mutateAsync({
        organizationId: activeOrgId,
        deckId: input.deckId,
        participatingStudentsCount: input.participatingStudentsCount,
        classroomSummaryAr: input.classroomSummaryAr,
      });
      await decksQuery.refetch();
      toast.success(`تم توثيق الشاهد بنجاح تحت معيار ${res.standardCode}.`);
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    } finally {
      setLinkingD007DeckId(null);
    }
  };

  const handleCreateWhiteboard = async (input: {
    titleAr: string;
    promptAr: string;
    subjectAr?: string;
    gradeAr?: string;
    maxCards: number;
  }): Promise<number | null> => {
    if (!activeOrgId) return null;
    try {
      const res = await createBoardMut.mutateAsync({
        organizationId: activeOrgId,
        titleAr: input.titleAr,
        promptAr: input.promptAr,
        subjectAr: input.subjectAr,
        gradeAr: input.gradeAr,
        maxCards: input.maxCards,
      });
      await whiteboardsQuery.refetch();
      toast.success("تم إنشاء سبورة الفصل وإصدار رمز QR المباشر.");
      return res.whiteboard.id;
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
      return null;
    }
  };

  const handleToggleWhiteboardLock = async (whiteboardId: number, isLocked: boolean) => {
    if (!activeOrgId) return;
    setTogglingBoardId(whiteboardId);
    try {
      await toggleLockMut.mutateAsync({
        organizationId: activeOrgId,
        whiteboardId,
        isLocked,
      });
      await whiteboardsQuery.refetch();
      toast.success(isLocked ? "تم قفل السبورة بنجاح." : "تم فتح السبورة لاستقبال مشاركات الطلاب.");
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    } finally {
      setTogglingBoardId(null);
    }
  };

  const handleCreatePortalToken = async (input: {
    portalKind: "family" | "student";
    studentAliasId: number;
    expiresInDays: number;
    labelAr?: string;
  }) => {
    if (!activeOrgId) return;
    try {
      await createPortalTokenMut.mutateAsync({
        organizationId: activeOrgId,
        portalKind: input.portalKind,
        studentAliasId: input.studentAliasId,
        expiresInDays: input.expiresInDays,
        labelAr: input.labelAr,
      });
      await portalsQuery.refetch();
      toast.success("تم إصدار رابط QR الآمن للبوابة بنجاح.");
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    }
  };

  const handleRevokePortalToken = async (tokenId: number) => {
    if (!activeOrgId) return;
    setRevokingTokenId(tokenId);
    try {
      await revokePortalTokenMut.mutateAsync({
        organizationId: activeOrgId,
        tokenId,
      });
      await portalsQuery.refetch();
      toast.success("تم إبطال رابط البوابة فورًا.");
    } catch (err) {
      toast.error(extractSersPlayError(err).messageAr);
    } finally {
      setRevokingTokenId(null);
    }
  };

  const handleSaveByogKey = async (input: {
    scopeType: "user" | "organization";
    organizationId?: number;
    apiKey: string;
    label?: string;
  }) => {
    setInfraErrorMessage(null);
    try {
      const res = await saveByogMut.mutateAsync(input);
      await byogStatusQuery.refetch();
      toast.success(`تم تشفير وحفظ مفتاح Gemini (${res.keyLast4Mask}).`);
    } catch (err) {
      const info = extractSersPlayError(err);
      setInfraErrorMessage(info.messageAr);
      toast.error(info.titleAr);
    }
  };

  const handleRevokeByogKey = async (input: {
    scopeType: "user" | "organization";
    organizationId?: number;
  }) => {
    setInfraErrorMessage(null);
    try {
      await revokeByogMut.mutateAsync(input);
      await byogStatusQuery.refetch();
      toast.success("تم إبطال مفتاح Gemini بنجاح.");
    } catch (err) {
      const info = extractSersPlayError(err);
      setInfraErrorMessage(info.messageAr);
      toast.error(info.titleAr);
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="sers-play-studio-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  SERS-PLAY — v8.2-S14
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/60 px-3 py-1 text-xs font-bold text-emerald-100">
                  ٦ ألعاب · نافس KS-15 · سبورة QR · معامل PhET · D007
                </span>
              </div>

              <div className="mt-3">
                <AnimatedHeadlineSvg
                  as="h1"
                  text={`استوديو الألعاب التعليمية SERS-PLAY — ${activeOrgName}`}
                  subtitle={formatS14Text(
                    "ألعاب صفية تفاعلية، بطاقات SERS-Cards، تحدي نافس والكتاب التفاعلي، سبورة QR بلا دخول، معامل PhET، بوابات الأسرة والطالب، وخزنة BYOG المشفّرة.",
                    numeralMode,
                  )}
                  accentVariant="diriyah-gold"
                  headingClassName="text-2xl font-black leading-snug text-white dark:text-white sm:text-3xl"
                  subtitleClassName="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90"
                  testId="sers-play-hero-headline"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />

              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.length > 1 && <option value="">اختر المدرسة...</option>}
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          {/* Live Hero KPI Ribbon */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">الحقائب المحفوظة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS14Number(savedDecks.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">سبورات QR الحية</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS14Number(whiteboards.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">معامل PhET العربية</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS14Number(phetSimulations.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">روابط بوابات الأسرة والطالب</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS14Number(portalTokens.filter((t) => !t.isRevoked).length, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لاستوديو المعلم"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/studio"
              className="inline-flex min-h-9 items-center rounded-lg bg-[#F3DFA2] px-3 text-[#063330] transition hover:bg-[#f7e8b9]"
            >
              العودة لاستوديو المعلم الذكي
            </Link>
            <Link
              href="/teaching/class-tools"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              أدوات الحصة التفاعلية
            </Link>
            <Link
              href="/evidence"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مكتبة الشواهد (D007)
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-black text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة من القائمة أعلاه لعزل الحقائب والسبورات وبوابات الأسر.
          </section>
        )}

        {!orgsQuery.isLoading && orgs.length === 0 && (
          <section
            role="status"
            className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <p className="font-bold text-slate-950 dark:text-slate-50">
              يمكنك تجربة الألعاب ومعامل PhET مباشرة، أو ربط مدرسة لحفظ الحقائب وإصدار رموز QR.
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              اربط مدرستك من{" "}
              <Link href="/account" className="font-bold text-[#0D5C46] underline dark:text-[#F3DFA2]">
                صفحة الحساب والمدرسة
              </Link>
              .
            </p>
          </section>
        )}

        {/* 6 Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <div
            role="tablist"
            aria-label="أقسام استوديو SERS-PLAY"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {SERS_PLAY_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`sers-play-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`sers-play-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#F3DFA2]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? "text-[#F3DFA2]" : "text-slate-500 dark:text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{formatS14Text(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`sers-play-panel-${activeTab}`}
          aria-labelledby={`sers-play-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "games-cards" && (
            <PlayableMiniGamesTab
              numeralMode={numeralMode}
              savedDecks={savedDecks}
              activeOrgId={activeOrgId}
              isSavingDeck={saveDeckMut.isPending}
              isDeletingDeckId={deletingDeckId}
              isExportingDeckId={exportingDeckId}
              isLinkingD007DeckId={linkingD007DeckId}
              onSaveDeck={handleSaveDeck}
              onDeleteDeck={handleDeleteDeck}
              onExportDualPptx={handleExportDualPptx}
              onLinkEvidenceD007={handleLinkEvidenceD007}
            />
          )}

          {activeTab === "nafis-flipbook" && (
            <NafisFlipbookTab
              numeralMode={numeralMode}
              activeOrgId={activeOrgId}
              isSavingDeck={saveDeckMut.isPending}
              onSaveNafisFlipbookDeck={(input) => handleSaveDeck(input)}
            />
          )}

          {activeTab === "whiteboard-qr" && (
            <ClassroomWhiteboardTab
              numeralMode={numeralMode}
              activeOrgId={activeOrgId}
              whiteboards={whiteboards}
              isCreating={createBoardMut.isPending}
              isTogglingLockId={togglingBoardId}
              isRefreshing={whiteboardsQuery.isFetching}
              onCreateWhiteboard={handleCreateWhiteboard}
              onToggleLock={handleToggleWhiteboardLock}
              onRefreshBoards={() => void whiteboardsQuery.refetch()}
            />
          )}

          {activeTab === "phet-labs" && (
            <PhetLabsTab numeralMode={numeralMode} simulations={phetSimulations} />
          )}

          {activeTab === "family-student-portals" && (
            <FamilyStudentPortalsTab
              numeralMode={numeralMode}
              activeOrgId={activeOrgId}
              tokens={portalTokens}
              studentAliases={studentAliases}
              isCreating={createPortalTokenMut.isPending}
              isRevokingId={revokingTokenId}
              onCreateToken={handleCreatePortalToken}
              onRevokeToken={handleRevokePortalToken}
            />
          )}

          {activeTab === "infra-byog" && (
            <PlatformInfraByogTab
              numeralMode={numeralMode}
              activeOrgId={activeOrgId}
              activeOrgName={activeOrgName}
              scopeType={byogScopeType}
              onScopeTypeChange={setByogScopeType}
              storageStatus={storageStatusQuery.data ?? null}
              pdfQueueStats={pdfQueueStatsQuery.data ?? null}
              byogStatus={byogStatusQuery.data ?? null}
              isLoadingStatus={storageStatusQuery.isFetching || pdfQueueStatsQuery.isFetching}
              isSavingKey={saveByogMut.isPending}
              isRevokingKey={revokeByogMut.isPending}
              errorMessage={infraErrorMessage}
              onSaveByogKey={handleSaveByogKey}
              onRevokeByogKey={handleRevokeByogKey}
              onRefreshTelemetry={() => {
                void storageStatusQuery.refetch();
                void pdfQueueStatsQuery.refetch();
                void byogStatusQuery.refetch();
              }}
            />
          )}
        </div>
      </div>
    </main>
  );
}
