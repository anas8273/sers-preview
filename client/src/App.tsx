import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import ReportPdfActions from "./components/ReportPdfActions";
import ReportShareActions from "./components/ReportShareActions";
import { ThemeProvider } from "./contexts/ThemeContext";
import { lazy, Suspense, useEffect } from "react";
import PrivateWorkspace from "./components/PrivateWorkspace";
import WorkspaceShell from "./components/WorkspaceShell";
import SersCopilotDrawer from "./components/SersCopilotDrawer";
import CommandPalette from "./components/CommandPalette";
import RoleOnboardingModal from "./components/RoleOnboardingModal";
import { installPwaChunkRecovery } from "./lib/pwa-recovery";
import LegalFooterLinks, { shouldShowLegalChrome } from "./components/LegalFooterLinks";
import CookieConsentBanner from "./components/CookieConsentBanner";

const Home = lazy(() => import("./pages/Home"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const TeacherStudioPage = lazy(() => import("./pages/TeacherStudioPage"));
const PublicOutput = lazy(() => import("./pages/PublicOutput"));
const WorkHub = lazy(() => import("./pages/WorkHub"));
const WorkDetail = lazy(() => import("./pages/WorkDetail"));
const WorkReportEditor = lazy(() => import("./pages/WorkReportEditor"));
const EvidenceLibrary = lazy(() => import("./pages/EvidenceLibrary"));
const ReviewsHub = lazy(() => import("./pages/ReviewsHub"));
const NotificationsHub = lazy(() => import("./pages/NotificationsHub"));
const AccountHub = lazy(() => import("./pages/AccountHub"));
const StatusSupportPage = lazy(() => import("./pages/StatusSupportPage"));
const PerformanceEvidence = lazy(() => import("./pages/PerformanceEvidence"));
const CertificateBuilder = lazy(() => import("./pages/CertificateBuilder"));
const GradeAnalysis = lazy(() => import("./pages/GradeAnalysis"));
const CoverBuilder = lazy(() => import("./pages/CoverBuilder"));
const TreatmentPlan = lazy(() => import("./pages/TreatmentPlan"));
const SectionPage = lazy(() => import("./pages/SectionPage"));
const SharedPortfolio = lazy(() => import("./pages/SharedPortfolio"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const TemplateManager = lazy(() => import("./pages/TemplateManager"));
const SuperAdminConsolePage = lazy(() => import("./pages/SuperAdminConsolePage"));
const SharedTemplate = lazy(() => import("./pages/SharedTemplate"));
const Store = lazy(() => import("./pages/Store"));
const PortfolioBuilder = lazy(() => import("./pages/PortfolioBuilder"));
const ReportCenter = lazy(() => import("./pages/ReportCenter"));
const SchoolRadio = lazy(() => import("./pages/SchoolRadio"));
const SmartCV = lazy(() => import("./pages/SmartCV"));
const ExamBuilder = lazy(() => import("./pages/ExamBuilder"));
const SharedOnlineExam = lazy(() => import("./pages/SharedOnlineExam"));
const AuditLog = lazy(() => import("./pages/AuditLog"));
const CatalogPage = lazy(() => import("./pages/CatalogPage"));
const SelfEvaluationPage = lazy(() => import("./pages/SelfEvaluationPage"));
const ReportAssistantPage = lazy(() => import("./pages/ReportAssistantPage"));
const LeadershipOpsPage = lazy(() => import("./pages/Modules/LeadershipOpsPage"));
const DiagnosticsModulesPage = lazy(() => import("./pages/Modules/DiagnosticsModulesPage"));
const SpecialistModulesPage = lazy(() => import("./pages/Modules/SpecialistModulesPage"));
const SupportModulesPage = lazy(() => import("./pages/Modules/SupportModulesPage"));
const RoleDiscoveryHub = lazy(() => import("./pages/RoleDiscoveryHub"));
const OfficialFormsStudioPage = lazy(() => import("./pages/OfficialFormsStudioPage"));
const EduToolsHubPage = lazy(() => import("./pages/EduToolsHubPage"));
const SchoolExecutiveHubPage = lazy(() => import("./pages/SchoolExecutiveHubPage"));
const VerifyDocumentPage = lazy(() => import("./pages/VerifyDocumentPage"));
// v8.0-S5 — legal center, contact, FAQ, live demo, pricing, privacy & quotes
const PrivacyPolicyPage = lazy(() => import("./pages/legal/PrivacyPolicyPage"));
const TermsPage = lazy(() => import("./pages/legal/TermsPage"));
const RefundPolicyPage = lazy(() => import("./pages/legal/RefundPolicyPage"));
const DataProcessingAgreementPage = lazy(() => import("./pages/legal/DataProcessingAgreementPage"));
const ContactPage = lazy(() => import("./pages/Contact"));
const FaqPage = lazy(() => import("./pages/Faq"));
const LiveDemoPage = lazy(() => import("./pages/LiveDemoPage"));
const PricingPage = lazy(() => import("./pages/Pricing"));
const PrivacyCenterPage = lazy(() => import("./pages/account/PrivacyCenterPage"));
const SchoolQuotePage = lazy(() => import("./pages/SchoolQuotePage"));
const SchoolQuoteVerifyPage = lazy(() => import("./pages/SchoolQuoteVerifyPage"));
// v8.1-S6 — SERS-OMR, Qudrat & Tahsili planner (M-11), and Classroom Toolkit (M-14)
const OmrStudioPage = lazy(() => import("./pages/OmrStudioPage"));
const QudratTahsiliPage = lazy(() => import("./pages/QudratTahsiliPage"));
const ClassToolsPage = lazy(() => import("./pages/ClassToolsPage"));
// v8.1-S7 — School Health (`SCH-HEALTH`) workspace & public parent QR forms
const SchoolHealthPage = lazy(() => import("./pages/SchoolHealthPage"));
const PublicHealthQrPage = lazy(() => import("./pages/PublicHealthQrPage"));
// v8.1-S8 — PE & School Sports (`PE-SPORTS`), Teacher Daily Toolkit, 7 Free Viral Tools & Dynamic QR Portfolio
const PeSportsPage = lazy(() => import("./pages/PeSportsPage"));
const TeacherToolkitPage = lazy(() => import("./pages/TeacherToolkitPage"));
const PublicViralToolsPage = lazy(() => import("./pages/PublicViralToolsPage"));
const PublicPortfolioSharePage = lazy(() => import("./pages/PublicPortfolioSharePage"));
// v8.1-S9 — School Timing (`SCH-TIMING`), Offline Kiosk TV Display (`/kiosk/:token`) & Public Staff QR Vote (`/p/staff-vote/:token`)
const SchoolTimingPage = lazy(() => import("./pages/SchoolTimingPage"));
const KioskDisplayPage = lazy(() => import("./pages/KioskDisplayPage"));
const PublicStaffVotePage = lazy(() => import("./pages/PublicStaffVotePage"));
// v8.1-S10a — Paperless School (`KS-06`), Public Parent Action, Visit Readiness (`KS-08`/`C-13`), Reviewer Portals, Class Visit (`C-07`) & Legacy PDF Audit (`C-03`)
const PaperlessSchoolPage = lazy(() => import("./pages/PaperlessSchoolPage"));
const PublicParentActionPage = lazy(() => import("./pages/PublicParentActionPage"));
const VisitReadinessPage = lazy(() => import("./pages/VisitReadinessPage"));
const PublicReviewerPortalPage = lazy(() => import("./pages/PublicReviewerPortalPage"));
const ClassVisitPage = lazy(() => import("./pages/ClassVisitPage"));
const PdfAuditPage = lazy(() => import("./pages/PdfAuditPage"));
// v8.1-S10b — Billing & ZATCA Portal (`/billing`), 30-Min School Setup Wizard (`/account/setup-wizard`), Drive RAG & PDPL Governance (`/support/ai-knowledge`)
const BillingPortalPage = lazy(() => import("./pages/BillingPortalPage"));
const SchoolSetupWizardPage = lazy(() => import("./pages/SchoolSetupWizardPage"));
const AiKnowledgeGovernancePage = lazy(() => import("./pages/AiKnowledgeGovernancePage"));
// v8.2-S11 — 5-Track Saudi HS Timetable Solver (`CSP + 6×1 Kempe-Chain + LNS`), Mid-Term Repair & Care Cards (`/support/timetable-solver`)
const TimetableSolverPage = lazy(() => import("./pages/TimetableSolverPage"));
// v8.2-S12 — EXAM-PROCTOR (`/support/exam-proctor`), Public Seat Lookup (`KS-14` `/p/exam-seat/:token`), Smart Classroom Seating (`M-04` `/teaching/seating`), & Year Rollover (`M-06` `/support/year-rollover`)
const ExamProctorPage = lazy(() => import("./pages/ExamProctorPage"));
const PublicExamSeatLookupPage = lazy(() => import("./pages/PublicExamSeatLookupPage"));
const ClassroomSeatingPage = lazy(() => import("./pages/ClassroomSeatingPage"));
const YearRolloverPage = lazy(() => import("./pages/YearRolloverPage"));
// v8.2-S13 — Specialists Deepening & 136/136 Smart Docs (`/support/specialists-v2`) + Activity, 40h Volunteering, Radio & Cultural Ambassador 13 Forms (`/support/activity-culture`)
const SpecialistsDeepPage = lazy(() => import("./pages/SpecialistsDeepPage"));
const ActivityCulturePage = lazy(() => import("./pages/ActivityCulturePage"));
// v8.2-S14 — SERS-PLAY (`/teaching/play`), Zero-Login QR Whiteboard (`C-04` `/p/board/:token`), Family & Student Portals (`/p/family/:token`, `/p/student/:token`)
const SersPlayStudioPage = lazy(() => import("./pages/SersPlayStudioPage"));
const PublicWhiteboardPage = lazy(() => import("./pages/PublicWhiteboardPage"));
const PublicFamilyStudentPortalPage = lazy(() => import("./pages/PublicFamilyStudentPortalPage"));
// v8.3-S15 — 3D Interactive Classroom Lab (`/teaching/3d-lab`, lazy `vendor-three` isolated)
const Sers3dLabPage = lazy(() => import("./pages/Sers3dLabPage"));
// v8.3-S16 — Gemini Media Studio (`/teaching/media-studio`)
const GeminiMediaStudioPage = lazy(() => import("./pages/GeminiMediaStudioPage"));
// v8.3-S17 — Browser Companion Bridge (`/account/companion`)
const CompanionBridgePage = lazy(() => import("./pages/CompanionBridgePage"));
// v8.3-S18 — WebAuthn Passkeys & Account Security (`/account/security`)
const AccountSecurityPage = lazy(() => import("./pages/AccountSecurityPage"));

function LoadingFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]" dir="rtl">
      <div className="text-center">
        <div className="w-10 h-10 border-4 border-teal-200 border-t-teal-700 rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm text-slate-600" style={{ fontFamily: "'Tajawal', sans-serif" }}>جاري التحميل...</p>
      </div>
    </div>
  );
}

function Router() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <Switch>
        <Route path={"/output/:token"} component={PublicOutput} />
        <Route path={"/verify/:code"} component={VerifyDocumentPage} />
        <Route path={"/verify"} component={VerifyDocumentPage} />
        <Route path={"/"} component={Home} />
        <Route path={"/login"} component={LoginPage} />
        <Route path={"/register"} component={RegisterPage} />
        <Route path={"/reset-password"} component={ResetPasswordPage} />
        <Route path={"/studio"} component={TeacherStudioPage} />
        <Route path={"/forms/:slug"} component={OfficialFormsStudioPage} />
        <Route path={"/forms"} component={OfficialFormsStudioPage} />
        <Route path={"/official-forms"} component={OfficialFormsStudioPage} />
        <Route path={"/edu-tools"} component={EduToolsHubPage} />
        <Route path={"/school-hub"} component={SchoolExecutiveHubPage} />
        <Route path={"/discovery"} component={RoleDiscoveryHub} />
        <Route path={"/work/:id/report"} component={WorkReportEditor} />
        <Route path={"/work/:id"} component={WorkDetail} />
        <Route path={"/work"}><WorkHub /></Route>
        <Route path={"/assistant"} component={ReportAssistantPage} />
        <Route path={"/reports/assistant"} component={ReportAssistantPage} />
        <Route path={"/evidence"} component={EvidenceLibrary} />
        <Route path={"/self-evaluation"} component={SelfEvaluationPage} />
        <Route path={"/modules/leadership"} component={LeadershipOpsPage} />
        <Route path={"/modules/diagnostics"} component={DiagnosticsModulesPage} />
        <Route path={"/modules/specialist"} component={SpecialistModulesPage} />
        <Route path={"/modules/support"} component={SupportModulesPage} />
        <Route path={"/reviews"} component={ReviewsHub} />
        <Route path={"/notifications"} component={NotificationsHub} />
        <Route path={"/account/privacy"} component={PrivacyCenterPage} />
        <Route path={"/account/setup-wizard"} component={SchoolSetupWizardPage} />
        <Route path={"/account/companion"} component={CompanionBridgePage} />
        <Route path={"/account/security"} component={AccountSecurityPage} />
        <Route path={"/account"} component={AccountHub} />
        <Route path={"/status"} component={StatusSupportPage} />
        <Route path={"/catalog"} component={CatalogPage} />
        <Route path={"/legal/privacy"} component={PrivacyPolicyPage} />
        <Route path={"/legal/terms"} component={TermsPage} />
        <Route path={"/legal/refund"} component={RefundPolicyPage} />
        <Route path={"/legal/dpa"} component={DataProcessingAgreementPage} />
        <Route path={"/legal"} component={PrivacyPolicyPage} />
        <Route path={"/contact"} component={ContactPage} />
        <Route path={"/faq"} component={FaqPage} />
        <Route path={"/demo"} component={LiveDemoPage} />
        <Route path={"/pricing"} component={PricingPage} />
        <Route path={"/school-quote/verify"} component={SchoolQuoteVerifyPage} />
        <Route path={"/school-quote"} component={SchoolQuotePage} />
        <Route path={"/teaching/omr"} component={OmrStudioPage} />
        <Route path={"/teaching/qudrat"} component={QudratTahsiliPage} />
        <Route path={"/teaching/class-tools"} component={ClassToolsPage} />
        <Route path={"/support/health"} component={SchoolHealthPage} />
        <Route path={"/p/health-intake/:token"} component={PublicHealthQrPage} />
        <Route path={"/p/vaccination/:token"} component={PublicHealthQrPage} />
        <Route path={"/support/pe-sports"} component={PeSportsPage} />
        <Route path={"/teaching/toolkit"} component={TeacherToolkitPage} />
        <Route path={"/tools"} component={PublicViralToolsPage} />
        <Route path={"/p/portfolio/:token"} component={PublicPortfolioSharePage} />
        <Route path={"/support/timing"} component={SchoolTimingPage} />
        <Route path={"/support/timetable-solver"} component={TimetableSolverPage} />
        <Route path={"/kiosk/:token"} component={KioskDisplayPage} />
        <Route path={"/p/staff-vote/:token"} component={PublicStaffVotePage} />
        <Route path={"/support/paperless"} component={PaperlessSchoolPage} />
        <Route path={"/p/action/:token"} component={PublicParentActionPage} />
        <Route path={"/support/visit-readiness"} component={VisitReadinessPage} />
        <Route path={"/p/evaluator/:token"} component={PublicReviewerPortalPage} />
        <Route path={"/p/supervisor/:token"} component={PublicReviewerPortalPage} />
        <Route path={"/teaching/class-visit"} component={ClassVisitPage} />
        <Route path={"/tools/pdf-audit"} component={PdfAuditPage} />
        <Route path={"/billing"} component={BillingPortalPage} />
        <Route path={"/support/ai-knowledge"} component={AiKnowledgeGovernancePage} />
        <Route path={"/support/exam-proctor"} component={ExamProctorPage} />
        <Route path={"/p/exam-seat/:token"} component={PublicExamSeatLookupPage} />
        <Route path={"/teaching/seating"} component={ClassroomSeatingPage} />
        <Route path={"/support/year-rollover"} component={YearRolloverPage} />
        <Route path={"/support/specialists-v2"} component={SpecialistsDeepPage} />
        <Route path={"/support/activity-culture"} component={ActivityCulturePage} />
        <Route path={"/teaching/play"} component={SersPlayStudioPage} />
        <Route path={"/teaching/3d-lab"} component={Sers3dLabPage} />
        <Route path={"/teaching/media-studio"} component={GeminiMediaStudioPage} />
        <Route path={"/p/board/:token"} component={PublicWhiteboardPage} />
        <Route path={"/p/family/:token"} component={PublicFamilyStudentPortalPage} />
        <Route path={"/p/student/:token"} component={PublicFamilyStudentPortalPage} />

        {/* Existing capabilities stay available during migration, but are no longer the product IA. */}
        <Route path={"/performance-evidence"} component={PerformanceEvidence} />
        <Route path={"/certificates"} component={CertificateBuilder} />
        <Route path={"/grade-analysis"} component={GradeAnalysis} />
        <Route path={"/covers"} component={CoverBuilder} />
        <Route path={"/treatment-plans"} component={TreatmentPlan} />
        <Route path={"/section/:sectionId"} component={SectionPage} />
        <Route path={"/share/:token"} component={SharedPortfolio} />
        <Route path={"/admin"} component={AdminDashboard} />
        <Route path={"/admin/templates"} component={TemplateManager} />
        <Route path={"/super-admin"} component={SuperAdminConsolePage} />
        <Route path={"/shared-template/:token"} component={SharedTemplate} />
        <Route path={"/store"} component={Store} />
        <Route path={"/portfolio"} component={PortfolioBuilder} />
        <Route path={"/reports"}><WorkHub reportsOnly /></Route>
        <Route path={"/reports/legacy"} component={ReportCenter} />
        <Route path={"/school-radio"} component={SchoolRadio} />
        <Route path={"/smart-cv"} component={SmartCV} />
        <Route path={"/exams"} component={ExamBuilder} />
        <Route path={"/exam/:token"} component={SharedOnlineExam} />
        <Route path={"/audit-log"} component={AuditLog} />
        <Route path={"/404"} component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function SkipToContentLink() {
  const handleSkip = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const mainEl = document.querySelector<HTMLElement>("main") ?? document.getElementById("sers-main-content");
    if (!mainEl) return;
    event.preventDefault();
    if (!mainEl.hasAttribute("tabindex")) {
      mainEl.setAttribute("tabindex", "-1");
    }
    mainEl.focus({ preventScroll: false });
    mainEl.scrollIntoView?.({ block: "start" });
  };

  return (
    <a
      href="#sers-main-content"
      onClick={handleSkip}
      className="sers-skip-link no-print"
    >
      تجاوز إلى المحتوى الرئيسي
    </a>
  );
}

function isPublicVerifyRoute(location: string): boolean {
  return location === "/verify" || location.startsWith("/verify/");
}

function AppChrome() {
  const [location] = useLocation();
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("sers:report-action-panel-open", { detail: { panel: "none" } }));
  }, [location]);
  if (location.startsWith("/output/")) return null;
  if (isPublicVerifyRoute(location)) return null;
  if (
    location.startsWith("/share/") ||
    location.startsWith("/shared-exam/") ||
    location.startsWith("/exam/") ||
    location === "/p" ||
    location.startsWith("/p/") ||
    location === "/kiosk" ||
    location.startsWith("/kiosk/")
  ) {
    return null;
  }
  return (
    <div className="no-print" data-sers-chrome="true">
      <CommandPalette />
      <RoleOnboardingModal />
      <SersCopilotDrawer />
      <ReportShareActions />
      <ReportPdfActions />
    </div>
  );
}

function LegalChrome() {
  const [location] = useLocation();
  if (
    location === "/kiosk" ||
    location.startsWith("/kiosk/") ||
    location === "/p" ||
    location.startsWith("/p/")
  ) {
    return null;
  }
  if (!shouldShowLegalChrome(location)) return null;
  return (
    <>
      <LegalFooterLinks />
      <CookieConsentBanner />
    </>
  );
}

function AppShell() {
  const [location] = useLocation();
  if (isPublicVerifyRoute(location)) {
    return (
      <div id="sers-main-content" tabIndex={-1} className="outline-none min-w-0">
        <Router />
      </div>
    );
  }
  return (
    <PrivateWorkspace>
      <WorkspaceShell>
        <div id="sers-main-content" tabIndex={-1} className="outline-none min-w-0">
          <Router />
          <LegalChrome />
        </div>
        <AppChrome />
      </WorkspaceShell>
    </PrivateWorkspace>
  );
}

function App() {
  useEffect(() => installPwaChunkRecovery(), []);

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <SkipToContentLink />
          <Toaster />
          <AppShell />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
