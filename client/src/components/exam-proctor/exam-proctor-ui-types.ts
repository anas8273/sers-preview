/**
 * SERS v8.2-S12 — UI View Types for EXAM-PROCTOR, KS-14, M-04 Smart Classroom Seating,
 * and M-06 Non-Destructive Academic Year Rollover.
 */
import type {
  ClassroomDeskSeat,
  ClassroomSeatingLayoutMode,
  ClassroomSeatingMetrics,
  ExamKinshipRelation,
  ExamProctorRole,
  ExamSessionStatus,
  SeatingStudentInput,
  YearRolloverCarriedOverSnapshot,
  YearRolloverPreservedArchiveCounts,
  YearRolloverStatus,
} from "@shared/exam-proctor-contracts";

export type ExamProctorTabId =
  | "committees"
  | "proctoring"
  | "forms-23"
  | "public-seat"
  | "kinship-2026";

export interface ExamSessionView {
  readonly id: number;
  readonly organizationId: number;
  readonly titleAr: string;
  readonly academicYear: string;
  readonly termLabelAr: string;
  readonly startDateIso: string | null;
  readonly endDateIso: string | null;
  readonly status: ExamSessionStatus;
  readonly publicSeatLookupToken: string | null;
  readonly publicSeatLookupEnabled: boolean;
  readonly notesAr: string | null;
  readonly committeesCount: number;
  readonly seatsCount: number;
  readonly proctorsCount: number;
  readonly createdAtIso: string;
}

export interface ExamCommitteeView {
  readonly id: number;
  readonly sessionId: number;
  readonly committeeNumber: number;
  readonly nameAr: string;
  readonly roomLabelAr: string | null;
  readonly floorNumber: number;
  readonly maxSeats: number;
  readonly columnsCount: number;
  readonly assignedCount?: number;
}

export interface ExamSeatAssignmentView {
  readonly id?: number;
  readonly committeeId: number;
  readonly committeeNumber?: number;
  readonly committeeNameAr?: string;
  readonly studentCode: string;
  readonly studentNameAr: string;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly sectionLabelAr: string | null;
  readonly seatNumber: string;
  readonly rowIndex: number;
  readonly columnIndex: number;
}

export interface ExamProctorAssignmentView {
  readonly id: number;
  readonly sessionId: number;
  readonly committeeId: number;
  readonly committeeNumber?: number;
  readonly committeeNameAr?: string;
  readonly examDateIso: string;
  readonly periodIndex: number;
  readonly subjectNameAr: string;
  readonly proctorKey: string;
  readonly proctorNameAr: string;
  readonly proctorSubjects: readonly string[];
  readonly role: ExamProctorRole;
}

export interface ExamKinshipDeclarationView {
  readonly id: number;
  readonly organizationId: number;
  readonly sessionId: number | null;
  readonly proctorKey: string;
  readonly proctorNameAr: string;
  readonly studentCode: string;
  readonly studentNameAr: string;
  readonly relationCode: ExamKinshipRelation;
  readonly notesAr: string | null;
  readonly isActive: boolean;
  readonly createdAtIso: string;
}

export interface PublicExamSeatPortalMetaView {
  readonly schoolNameAr: string;
  readonly sessionTitleAr: string;
  readonly academicYear: string;
  readonly termLabelAr: string;
  readonly status: ExamSessionStatus;
  readonly committeesCount: number;
  readonly totalSeats: number;
}

export interface PublicExamSeatMatchView {
  readonly studentCode: string;
  readonly studentNameAr: string;
  readonly seatNumber: string;
  readonly gradeLabelAr: string;
  readonly sectionLabelAr: string | null;
  readonly committeeNumber: number;
  readonly committeeNameAr: string;
  readonly roomLabelAr: string | null;
  readonly floorNumber: number;
  readonly rowIndex: number;
  readonly columnIndex: number;
}

export interface ClassroomSeatingPlanView {
  readonly id: number;
  readonly organizationId: number | null;
  readonly titleAr: string;
  readonly classNameAr: string;
  readonly academicYear: string;
  readonly layoutMode: ClassroomSeatingLayoutMode;
  readonly rowsCount: number;
  readonly colsCount: number;
  readonly students: readonly SeatingStudentInput[];
  readonly separationPairs: ReadonlyArray<readonly [string, string]>;
  readonly seats: readonly ClassroomDeskSeat[];
  readonly metrics: ClassroomSeatingMetrics | null;
  readonly notesAr: string | null;
  readonly updatedAtIso: string;
}

export interface YearRolloverPreviewView {
  readonly organizationId: number;
  readonly organizationNameAr: string;
  readonly sourceAcademicYear: string;
  readonly targetAcademicYear: string;
  readonly alreadyRolledOver: boolean;
  readonly existingReceiptCode: string | null;
  readonly preservedArchive: YearRolloverPreservedArchiveCounts;
  readonly carriedOver: YearRolloverCarriedOverSnapshot;
  readonly nonDestructiveGuaranteeAr: string;
}

export interface YearRolloverRecordView {
  readonly id: number;
  readonly organizationId: number;
  readonly sourceAcademicYear: string;
  readonly targetAcademicYear: string;
  readonly status: YearRolloverStatus;
  readonly resetOperationalDrafts: boolean;
  readonly preservedArchive: YearRolloverPreservedArchiveCounts;
  readonly carriedOver: YearRolloverCarriedOverSnapshot;
  readonly integrityHashSha256: string;
  readonly receiptCode: string;
  readonly notesAr: string | null;
  readonly executedAtIso: string;
}
