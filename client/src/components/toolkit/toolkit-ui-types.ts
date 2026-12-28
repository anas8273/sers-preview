/**
 * SERS v8.1-S8 (TOOLKIT-VIRAL-UI) — View-Model Types for TeacherToolkitPage (6 tabs),
 * PublicViralToolsPage (7 free tools), and PublicPortfolioSharePage (3 views + QR scan counter).
 */

export type TeacherToolkitTabId =
  | "weekly-plan"
  | "tracking-sheet"
  | "whatsapp-cards"
  | "phrase-bank"
  | "license-tracker"
  | "voice-share";

export type ViralToolTabId =
  | "absence-10"
  | "brochure-6"
  | "good-morning"
  | "qr-youtube"
  | "hijri-converter"
  | "weighted-ratio"
  | "bulk-names";

export type PortfolioShareViewMode = "executive" | "gallery" | "timeline";

export interface WeeklyPlanDayRow {
  dayKey: "sun" | "mon" | "tue" | "wed" | "thu";
  dayLabelAr: string;
  lessonTopicAr: string;
  homeworkAr: string;
  goalsAr: string;
  notesAr: string;
}

export interface WeeklyPlanView {
  id: number | string;
  titleAr: string;
  subjectAr: string;
  gradeSectionAr: string;
  weekNumber: number;
  termLabelAr: string;
  hijriRangeAr: string;
  days: WeeklyPlanDayRow[];
  updatedAtIso?: string;
}

export type TrackingMarkLevel = "excellent" | "good" | "needs_support" | "absent";

export interface TrackingStudentRow {
  id: string;
  studentCode: string;
  studentNameAr: string;
  participation: TrackingMarkLevel;
  homework: TrackingMarkLevel;
  skills: TrackingMarkLevel;
  score: number;
  noteAr: string;
}

export interface TrackingSheetView {
  id: number | string;
  titleAr: string;
  subjectAr: string;
  gradeSectionAr: string;
  weekLabelAr: string;
  students: TrackingStudentRow[];
  updatedAtIso?: string;
}

export interface CertificatePhraseItemView {
  id: string;
  categoryId: string;
  categoryLabelAr: string;
  audienceLabelAr: string;
  titleAr: string;
  bodyAr: string;
  tags?: readonly string[];
}

export type LicenseTier = "practitioner" | "advanced" | "expert";

export interface LicenseStandardCheckItem {
  code: string;
  titleAr: string;
  domainAr: string;
  completed: boolean;
}

export interface LicensePdActivityItem {
  id: string;
  titleAr: string;
  providerAr: string;
  hours: number;
  completedDateIso: string;
}

export interface LicenseTrackerView {
  tier: LicenseTier;
  licenseNumber: string;
  issueDateIso: string;
  expiryDateIso: string;
  targetHours: number;
  completedHours: number;
  standards: LicenseStandardCheckItem[];
  activities: LicensePdActivityItem[];
}

export interface VoiceGradeLedgerRow {
  id: string;
  barcode: string;
  studentNameAr: string;
  score: number | null;
  maxScore: number;
  lastTranscriptAr?: string;
}

export interface PortfolioShareLinkView {
  id: number | string;
  token: string;
  titleAr: string;
  ownerNameAr: string;
  roleTitleAr: string;
  schoolNameAr: string;
  defaultViewMode: PortfolioShareViewMode;
  youtubeUrl: string | null;
  isCumulativeMultiYear: boolean;
  yearsIncluded: string[];
  scanCount: number;
  isActive: boolean;
  createdAtIso: string;
}

export interface PublicPortfolioEvidenceItem {
  id: string;
  titleAr: string;
  standardTitleAr: string;
  academicYearLabel: string;
  dateLabelAr: string;
  summaryAr: string;
  categoryAr: string;
  verifiedCode?: string | null;
}

export interface PublicPortfolioShareData {
  token: string;
  titleAr: string;
  ownerNameAr: string;
  roleTitleAr: string;
  schoolNameAr: string;
  educationDirectorateAr: string;
  defaultViewMode: PortfolioShareViewMode;
  scanCount: number;
  isCumulativeMultiYear: boolean;
  yearsIncluded: string[];
  youtubeUrl: string | null;
  youtubeTitleAr?: string | null;
  overallScorePercent: number;
  standardsCoveredCount: number;
  standardsTotalCount: number;
  evidences: PublicPortfolioEvidenceItem[];
  updatedAtIso?: string;
}
