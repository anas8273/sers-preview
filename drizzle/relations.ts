import { relations } from "drizzle-orm";
import {
  users,
  portfolios,
  uploadedFiles,
  shareLinks,
  schoolAcademicYears,
  schoolSections,
  studentRosters,
  staffAssignments,
  externalActionTokens,
  whatsappDispatchTemplates,
  sharedDeviceSessions,
  evidenceCaptureInbox,
  evidenceMultiStandardLinks,
  organizationGovernanceSettings,
  featureFlags,
  supportTickets,
  saasAnnouncements,
} from "./schema";
import { academicYears, assets, organizations, workItems } from "./domain-core";

export const usersRelations = relations(users, ({ many }) => ({
  portfolios: many(portfolios),
  uploadedFiles: many(uploadedFiles),
  shareLinks: many(shareLinks),
  staffAssignments: many(staffAssignments),
  sharedDeviceSessions: many(sharedDeviceSessions),
  evidenceCaptureInboxItems: many(evidenceCaptureInbox),
  supportTickets: many(supportTickets, { relationName: "supportTicketRequester" }),
}));

export const portfoliosRelations = relations(portfolios, ({ one, many }) => ({
  user: one(users, { fields: [portfolios.userId], references: [users.id] }),
  reviewer: one(users, { fields: [portfolios.reviewedBy], references: [users.id] }),
  files: many(uploadedFiles),
  shareLinks: many(shareLinks),
}));

export const uploadedFilesRelations = relations(uploadedFiles, ({ one }) => ({
  user: one(users, { fields: [uploadedFiles.userId], references: [users.id] }),
  portfolio: one(portfolios, { fields: [uploadedFiles.portfolioId], references: [portfolios.id] }),
}));

export const shareLinksRelations = relations(shareLinks, ({ one }) => ({
  portfolio: one(portfolios, { fields: [shareLinks.portfolioId], references: [portfolios.id] }),
  user: one(users, { fields: [shareLinks.userId], references: [users.id] }),
}));

// ─── v8.0-S2 School Spine Relations ──────────────────────────────────────────
export const schoolAcademicYearsRelations = relations(schoolAcademicYears, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [schoolAcademicYears.organizationId],
    references: [organizations.id],
  }),
  coreAcademicYear: one(academicYears, {
    fields: [schoolAcademicYears.coreAcademicYearId],
    references: [academicYears.id],
  }),
  sections: many(schoolSections),
  studentRosters: many(studentRosters),
  staffAssignments: many(staffAssignments),
}));

export const schoolSectionsRelations = relations(schoolSections, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [schoolSections.organizationId],
    references: [organizations.id],
  }),
  academicYear: one(schoolAcademicYears, {
    fields: [schoolSections.academicYearId],
    references: [schoolAcademicYears.id],
  }),
  homeroomTeacher: one(users, {
    fields: [schoolSections.homeroomTeacherUserId],
    references: [users.id],
  }),
  studentRosters: many(studentRosters),
}));

export const studentRostersRelations = relations(studentRosters, ({ one }) => ({
  organization: one(organizations, {
    fields: [studentRosters.organizationId],
    references: [organizations.id],
  }),
  academicYear: one(schoolAcademicYears, {
    fields: [studentRosters.academicYearId],
    references: [schoolAcademicYears.id],
  }),
  section: one(schoolSections, {
    fields: [studentRosters.sectionId],
    references: [schoolSections.id],
  }),
}));

export const staffAssignmentsRelations = relations(staffAssignments, ({ one }) => ({
  organization: one(organizations, {
    fields: [staffAssignments.organizationId],
    references: [organizations.id],
  }),
  academicYear: one(schoolAcademicYears, {
    fields: [staffAssignments.academicYearId],
    references: [schoolAcademicYears.id],
  }),
  user: one(users, {
    fields: [staffAssignments.userId],
    references: [users.id],
  }),
}));

// ─── v8.0-S2 Tokens & Channels Relations ─────────────────────────────────────
export const externalActionTokensRelations = relations(externalActionTokens, ({ one }) => ({
  organization: one(organizations, {
    fields: [externalActionTokens.organizationId],
    references: [organizations.id],
  }),
  createdBy: one(users, {
    fields: [externalActionTokens.createdByUserId],
    references: [users.id],
  }),
}));

export const whatsappDispatchTemplatesRelations = relations(
  whatsappDispatchTemplates,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [whatsappDispatchTemplates.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const sharedDeviceSessionsRelations = relations(sharedDeviceSessions, ({ one }) => ({
  user: one(users, {
    fields: [sharedDeviceSessions.userId],
    references: [users.id],
  }),
}));

// ─── v8.0-S2 Evidence Interlink Bridge Relations ─────────────────────────────
export const evidenceCaptureInboxRelations = relations(evidenceCaptureInbox, ({ one }) => ({
  organization: one(organizations, {
    fields: [evidenceCaptureInbox.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [evidenceCaptureInbox.userId],
    references: [users.id],
  }),
  asset: one(assets, {
    fields: [evidenceCaptureInbox.assetId],
    references: [assets.id],
  }),
  linkedWorkItem: one(workItems, {
    fields: [evidenceCaptureInbox.linkedWorkItemId],
    references: [workItems.id],
  }),
}));

export const evidenceMultiStandardLinksRelations = relations(
  evidenceMultiStandardLinks,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [evidenceMultiStandardLinks.organizationId],
      references: [organizations.id],
    }),
    workItem: one(workItems, {
      fields: [evidenceMultiStandardLinks.workItemId],
      references: [workItems.id],
    }),
    verifiedBy: one(users, {
      fields: [evidenceMultiStandardLinks.verifiedByUserId],
      references: [users.id],
    }),
  }),
);

// ─── v8.0-S2 SaaS Ops & School Governance Relations ──────────────────────────
export const organizationGovernanceSettingsRelations = relations(
  organizationGovernanceSettings,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationGovernanceSettings.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const featureFlagsRelations = relations(featureFlags, ({ one }) => ({
  updatedBy: one(users, {
    fields: [featureFlags.updatedByUserId],
    references: [users.id],
  }),
}));

export const supportTicketsRelations = relations(supportTickets, ({ one }) => ({
  organization: one(organizations, {
    fields: [supportTickets.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [supportTickets.userId],
    references: [users.id],
    relationName: "supportTicketRequester",
  }),
  assignedAdmin: one(users, {
    fields: [supportTickets.assignedAdminUserId],
    references: [users.id],
    relationName: "supportTicketAssignee",
  }),
}));

export const saasAnnouncementsRelations = relations(saasAnnouncements, ({ one }) => ({
  createdBy: one(users, {
    fields: [saasAnnouncements.createdByUserId],
    references: [users.id],
  }),
}));
