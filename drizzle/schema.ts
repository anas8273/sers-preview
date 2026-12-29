import { index, int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, varchar, json, boolean, uniqueIndex } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  signatureAssetId: int("signatureAssetId"),
  signatureDataUrl: mediumtext("signatureDataUrl"),
  preferredVisualThemeId: varchar("preferredVisualThemeId", { length: 64 }),
  preferredNumeralMode: mysqlEnum("preferredNumeralMode", ["arabic_indic", "western"]),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, table => ({
  emailIdx: index("users_email_idx").on(table.email),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Audit Log ──────────────────────────────────────────────
// يُخزّن بيانات تشغيلية موجزة فقط، ولا يحتفظ بالنصوص الكاملة أو الأسرار.
export const auditLogs = mysqlTable("audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId").notNull(),
  action: varchar("action", { length: 128 }).notNull(),
  resourceType: varchar("resourceType", { length: 64 }).notNull(),
  resourceId: varchar("resourceId", { length: 128 }),
  portfolioId: int("portfolioId"),
  metadata: json("metadata").$type<Record<string, string | number | boolean | null>>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  actorActionCreatedIdx: index("audit_logs_actor_action_created_idx").on(table.actorUserId, table.action, table.createdAt),
  actorCreatedIdx: index("audit_logs_actor_created_idx").on(table.actorUserId, table.createdAt),
  portfolioCreatedIdx: index("audit_logs_portfolio_created_idx").on(table.portfolioId, table.createdAt),
}));

export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = typeof auditLogs.$inferInsert;

export const portfolios = mysqlTable("portfolios", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  jobTitle: varchar("jobTitle", { length: 255 }).notNull(),
  personalInfo: json("personalInfo").$type<Record<string, string>>().notNull(),
  criteriaData: json("criteriaData").$type<Record<string, any>>().notNull(),
  customCriteria: json("customCriteria").$type<any[]>(),
  themeId: varchar("themeId", { length: 64 }).default("classic"),
  completionPercentage: int("completionPercentage").default(0),
  status: mysqlEnum("status", ["draft", "submitted", "reviewed", "approved", "rejected"]).default("draft").notNull(),
  reviewNotes: text("reviewNotes"),
  reviewedBy: int("reviewedBy"),
  reviewedAt: timestamp("reviewedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userUpdatedIdx: index("portfolios_user_updated_idx").on(table.userId, table.updatedAt),
  statusUpdatedIdx: index("portfolios_status_updated_idx").on(table.status, table.updatedAt),
}));

export type Portfolio = typeof portfolios.$inferSelect;
export type InsertPortfolio = typeof portfolios.$inferInsert;

export const uploadedFiles = mysqlTable("uploaded_files", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  portfolioId: int("portfolioId"),
  fileKey: varchar("fileKey", { length: 512 }).notNull(),
  url: text("url").notNull(),
  originalName: varchar("originalName", { length: 512 }),
  mimeType: varchar("mimeType", { length: 128 }),
  fileSize: int("fileSize"),
  criterionId: varchar("criterionId", { length: 128 }),
  subEvidenceId: varchar("subEvidenceId", { length: 128 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  portfolioIdx: index("uploaded_files_portfolio_idx").on(table.portfolioId),
  userCreatedIdx: index("uploaded_files_user_created_idx").on(table.userId, table.createdAt),
}));

export type UploadedFile = typeof uploadedFiles.$inferSelect;
export type InsertUploadedFile = typeof uploadedFiles.$inferInsert;

// ─── Collaborative Evidence Comments ───────────────────────
export const evidenceComments = mysqlTable("evidence_comments", {
  id: int("id").autoincrement().primaryKey(),
  portfolioId: int("portfolioId").notNull(),
  criterionId: varchar("criterionId", { length: 128 }).notNull(),
  evidenceId: varchar("evidenceId", { length: 128 }).notNull(),
  userId: int("userId").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  portfolioCriterionEvidenceIdx: index("evidence_comments_lookup_idx").on(table.portfolioId, table.criterionId, table.evidenceId),
}));

export type EvidenceComment = typeof evidenceComments.$inferSelect;
export type InsertEvidenceComment = typeof evidenceComments.$inferInsert;

// ─── Online Exams ───────────────────────────────────────────
export const onlineExams = mysqlTable("online_exams", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  title: varchar("title", { length: 255 }).notNull(),
  subject: varchar("subject", { length: 255 }).notNull(),
  grade: varchar("grade", { length: 128 }).notNull(),
  semester: varchar("semester", { length: 64 }).notNull(),
  duration: varchar("duration", { length: 64 }).notNull(),
  themeId: varchar("themeId", { length: 64 }).notNull(),
  fontFamily: varchar("fontFamily", { length: 128 }).notNull(),
  questions: json("questions").$type<Array<Record<string, unknown>>>().notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type OnlineExam = typeof onlineExams.$inferSelect;
export type InsertOnlineExam = typeof onlineExams.$inferInsert;

export const onlineExamResponses = mysqlTable("online_exam_responses", {
  id: int("id").autoincrement().primaryKey(),
  onlineExamId: int("onlineExamId").notNull(),
  // Nullable keeps old clients compatible; only new submissions with an
  // attemptId receive database-backed idempotency.
  attemptId: varchar("attemptId", { length: 128 }),
  studentName: varchar("studentName", { length: 255 }).notNull(),
  studentId: varchar("studentId", { length: 128 }),
  answers: json("answers").$type<Record<string, string | number>>().notNull(),
  autoScore: int("autoScore").notNull().default(0),
  autoMaxScore: int("autoMaxScore").notNull().default(0),
  submittedAt: timestamp("submittedAt").defaultNow().notNull(),
}, table => ({
  attemptUnique: uniqueIndex("online_exam_response_attempt_unique").on(table.onlineExamId, table.attemptId),
  examSubmittedAt: index("online_exam_response_exam_submitted_at_idx").on(table.onlineExamId, table.submittedAt, table.id),
}));

export type OnlineExamResponse = typeof onlineExamResponses.$inferSelect;
export type InsertOnlineExamResponse = typeof onlineExamResponses.$inferInsert;

export const shareLinks = mysqlTable("share_links", {
  id: int("id").autoincrement().primaryKey(),
  portfolioId: int("portfolioId").notNull(),
  userId: int("userId").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  hasPassword: boolean("hasPassword").default(false),
  passwordHash: varchar("passwordHash", { length: 256 }),
  viewCount: int("viewCount").default(0),
  maxViews: int("maxViews").default(0),
  isActive: boolean("isActive").default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  portfolioIdx: index("share_links_portfolio_idx").on(table.portfolioId),
}));

export type ShareLink = typeof shareLinks.$inferSelect;
export type InsertShareLink = typeof shareLinks.$inferInsert;

// ─── Template Engine Types ────────────────────────────
export type TemplateFieldType = 'text' | 'textarea' | 'date' | 'select' | 'number' | 'image' | 'list' | 'signatures';

export interface TemplateField {
  id: string;
  label: string;
  type: TemplateFieldType;
  placeholder?: string;
  required?: boolean;
  options?: string[]; // for select type
  defaultValue?: string;
  gridColumn?: string; // e.g. '1 / 3' for spanning
}

export interface TemplateSection {
  id: string;
  title: string;
  titleBg?: string; // gradient or color for section title
  columns?: number; // 1 or 2 column layout
  fields: TemplateField[];
}

export type LayoutType = 
  | 'dark-header-table'
  | 'dark-header-simple'
  | 'white-header-classic'
  | 'white-header-sidebar'
  | 'white-header-light'
  | 'white-header-multi'
  | 'minimal-clean';

export type FieldStyle = 'table' | 'fieldset' | 'underlined' | 'cards' | 'minimal';
export type TitleStyle = 'full-width' | 'bordered' | 'underlined' | 'rounded' | 'badge' | 'simple';
export type SignatureStyle = 'boxed' | 'lined' | 'simple' | 'stamped';
export type FooterStyle = 'gradient' | 'solid' | 'line' | 'none';

export interface TemplateLayout {
  version: number;
  pageSize?: 'A4' | 'letter';
  direction?: 'rtl' | 'ltr';
  // New layout system
  layoutType?: LayoutType;
  fieldStyle?: FieldStyle;
  titleStyle?: TitleStyle;
  signatureStyle?: SignatureStyle;
  footerStyle?: FooterStyle;
  // Legacy fields
  headerStyle?: 'full-width' | 'centered' | 'minimal';
  showMoeLogo?: boolean;
  showSchoolLogo?: boolean;
  showEvidenceSection?: boolean;
  evidenceDisplay?: 'images' | 'qr' | 'mixed';
  sections: TemplateSection[];
  footerText?: string;
  signatureLabels?: { right: string; left: string };
}

// ─── PDF Templates (Themes) ────────────────────────────────
export const pdfTemplates = mysqlTable("pdf_templates", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  headerBg: varchar("headerBg", { length: 128 }).notNull().default("linear-gradient(135deg, #059669, #047857)"),
  headerText: varchar("headerText", { length: 32 }).notNull().default("#ffffff"),
  accent: varchar("accent", { length: 32 }).notNull().default("#059669"),
  borderColor: varchar("borderColor", { length: 32 }).notNull().default("#e5e7eb"),
  bodyBg: varchar("bodyBg", { length: 32 }).notNull().default("#ffffff"),
  fontFamily: varchar("fontFamily", { length: 128 }).default("'Cairo', 'Tajawal', sans-serif"),
  coverImageUrl: text("coverImageUrl"),
  logoUrl: text("logoUrl"),
  // Template Engine: JSON structure defining the layout and dynamic fields
  templateLayout: json("templateLayout").$type<TemplateLayout>(),
  isDefault: boolean("isDefault").default(false),
  isActive: boolean("isActive").default(true),
  sortOrder: int("sortOrder").default(0),
  shareToken: varchar("shareToken", { length: 128 }).unique(),
  isShared: boolean("isShared").default(false),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PdfTemplate = typeof pdfTemplates.$inferSelect;
export type InsertPdfTemplate = typeof pdfTemplates.$inferInsert;

// ─── User Custom Themes (حفظ الثيمات المخصصة للمستخدم) ────────────────────
export const userThemes = mysqlTable("user_themes", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  themeData: json("themeData").$type<Record<string, any>>().notNull(),
  isDefault: boolean("isDefault").default(false),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userIdx: index("user_themes_user_idx").on(table.userId),
}));

export type UserTheme = typeof userThemes.$inferSelect;
export type InsertUserTheme = typeof userThemes.$inferInsert;

// ─── Notification Runtime States (Durable Preferences, Snoozes, Reminders, Cancellations) ───
export const notificationRuntimeStates = mysqlTable(
  "notification_runtime_states",
  {
    stateKey: varchar("stateKey", { length: 191 }).primaryKey(),
    category: mysqlEnum("category", [
      "preference",
      "snooze",
      "reminder",
      "cancelled_target",
    ]).notNull(),
    userId: int("userId"),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("notif_runtime_cat_user_idx").on(table.category, table.userId),
    index("notif_runtime_user_cat_idx").on(table.userId, table.category),
  ],
);

export type NotificationRuntimeState = typeof notificationRuntimeStates.$inferSelect;
export type InsertNotificationRuntimeState = typeof notificationRuntimeStates.$inferInsert;

// ─── Password Reset Tokens (A28: SHA-256 hashed, TTL-expiring, atomic single-use) ───
export const passwordResetTokens = mysqlTable(
  "password_reset_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expiresAt").notNull(),
    usedAt: timestamp("usedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("password_reset_tokens_user_idx").on(table.userId),
    index("password_reset_tokens_expires_idx").on(table.expiresAt),
  ],
);

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertPasswordResetToken = typeof passwordResetTokens.$inferInsert;

export {
  upgradeOrders,
  UPGRADE_ORDERS_CREATE_TABLE_SQL,
  type UpgradeOrderRow,
  type InsertUpgradeOrderRow,
} from "./upgrade-orders";

export {
  CALENDAR_REGIONS,
  SCHOOL_ACADEMIC_YEAR_STATUSES,
  SCHOOL_STAGES,
  SCHOOL_GENDER_MODES,
  STUDENT_ENROLLMENT_STATUSES,
  schoolAcademicYears,
  schoolSections,
  studentRosters,
  staffAssignments,
  type SchoolAcademicYear,
  type InsertSchoolAcademicYear,
  type SchoolSection,
  type InsertSchoolSection,
  type StudentRoster,
  type InsertStudentRoster,
  type StaffAssignment,
  type InsertStaffAssignment,
} from "./school-spine";

export {
  EXTERNAL_ACTION_TOKEN_PURPOSES,
  externalActionTokens,
  whatsappDispatchTemplates,
  sharedDeviceSessions,
  type ExternalActionToken,
  type InsertExternalActionToken,
  type WhatsappDispatchTemplate,
  type InsertWhatsappDispatchTemplate,
  type SharedDeviceSession,
  type InsertSharedDeviceSession,
} from "./tokens-channels";

export {
  EVIDENCE_SOURCE_CHANNELS,
  EVIDENCE_TRIAGE_STATUSES,
  EVIDENCE_INTERLINK_FRAMEWORKS,
  evidenceCaptureInbox,
  evidenceMultiStandardLinks,
  type EvidenceCaptureInboxRow,
  type InsertEvidenceCaptureInboxRow,
  type EvidenceMultiStandardLink,
  type InsertEvidenceMultiStandardLink,
} from "./evidence-interlink";

export {
  NUMERAL_MODES,
  ETEC_TRACKS,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  SAAS_ANNOUNCEMENT_SEVERITIES,
  organizationGovernanceSettings,
  featureFlags,
  supportTickets,
  saasAnnouncements,
  type SchoolStageValue,
  type OrganizationGovernanceSettings,
  type InsertOrganizationGovernanceSettings,
  type FeatureFlag,
  type InsertFeatureFlag,
  type SupportTicket,
  type InsertSupportTicket,
  type SaasAnnouncement,
  type InsertSaasAnnouncement,
} from "./saas-ops";



export {
  DATA_LIFECYCLE_REQUEST_KINDS,
  DATA_LIFECYCLE_REQUEST_STATUSES,
  SCHOOL_QUOTE_STAGES,
  dataLifecycleRequests,
  schoolQuotes,
  type DataLifecycleRequest,
  type InsertDataLifecycleRequest,
  type SchoolQuote,
  type InsertSchoolQuote,
} from "./privacy-quotes";

export {
  OMR_ESSAY_SOURCES,
  omrAssessments,
  omrScanSubmissions,
  omrEssayDrafts,
  qudratStudyPlans,
  classToolPresets,
  type OmrAssessment,
  type InsertOmrAssessment,
  type OmrScanSubmission,
  type InsertOmrScanSubmission,
  type OmrEssayDraft,
  type InsertOmrEssayDraft,
  type QudratStudyPlan,
  type InsertQudratStudyPlan,
  type ClassToolPreset,
  type InsertClassToolPreset,
} from "./omr";

export * from "./school-health";
export * from "./pe-sports";
export * from "./sch-timing";
export * from "./launch-ops";
export * from "./launch-commerce";
export * from "./timetable-solver";
export * from "./exam-proctor";
export * from "./specialist-deepening";
export * from "./sers-play";
export * from "./v8-s15-3d-lab";
export * from "./v8-s16-media-studio";
export * from "./v8-s17-companion";
export * from "./v8-s18-national-scale";




