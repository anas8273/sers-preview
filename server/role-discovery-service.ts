import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { contentBlocks, memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  schoolModuleRecords,
  waitDutyRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { HIJRI_SCHOOL_CALENDAR_TRIGGERS } from "../shared/hijri-school-triggers";
import {
  getRolePack,
  isValidRolePackId,
  ROLE_PACK_REGISTRY,
  TEAM_PACK_LIST,
  type AcceptedRolePackId,
  type RolePackId,
} from "../shared/role-pack-registry";
import { getVersionedRoleStandardStatus } from "../shared/role-standards-catalog";
import { isAssignmentWritableNow } from "./assignment-db";
import {
  SCHOOL_MODULE_METADATA,
  type PrincipalControlEntry,
  type RoleDiscoveryAssignmentSummary,
  type RoleDiscoveryGroup,
  type RoleDiscoveryItem,
  type RoleDiscoveryTeamEntry,
} from "../shared/school-modules-contracts";
import { getDb } from "./db";
import {
  canAccessConfidentialMinorWork,
  isConfidentialMinorWork,
} from "./specialist-privacy";

export type RoleDiscoveryProvider = (context: {
  userId: number;
  organizationId: number;
  membershipRole: string;
  assignments: RoleDiscoveryAssignmentSummary[];
}) => Promise<RoleDiscoveryItem[]> | RoleDiscoveryItem[];

const registeredProviders: RoleDiscoveryProvider[] = [];

export function registerRoleDiscoveryProvider(provider: RoleDiscoveryProvider): () => void {
  registeredProviders.push(provider);
  return () => {
    const idx = registeredProviders.indexOf(provider);
    if (idx >= 0) registeredProviders.splice(idx, 1);
  };
}

function baselineRolePackForMembershipRole(role: string): RolePackId {
  switch (role) {
    case "owner":
      return "principal";
    case "reviewer":
      return "reviewer-supervisor";
    case "admin":
      // Generic org admin without an explicit deputy-academic / deputy-school assignment
      // receives student/general governance scope (never WAIT-DUTY or LAB-INV unless assigned).
      return "deputy-student";
    default:
      return "teacher-general";
  }
}

export async function getRoleDiscoveryItems(
  userId: number,
  organizationId?: number,
): Promise<{ groups: RoleDiscoveryGroup[]; items: RoleDiscoveryItem[] }> {
  const db = await getDb();
  if (!db) return { groups: [], items: [] };

  const activeMemberships = await db
    .select({
      organizationId: memberships.organizationId,
      role: memberships.role,
      orgName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
        organizationId !== undefined
          ? eq(memberships.organizationId, organizationId)
          : undefined,
      ),
    );

  if (activeMemberships.length === 0) {
    return { groups: [], items: [] };
  }

  const targetOrgIds = activeMemberships.map(m => m.organizationId);
  const now = new Date();

  const [assignmentRows, moduleRows, waitDutyRows, workRows] = await Promise.all([
    db
      .select()
      .from(workAssignments)
      .where(
        and(
          eq(workAssignments.assigneeUserId, userId),
          inArray(workAssignments.organizationId, targetOrgIds),
          eq(workAssignments.status, "active"),
        ),
      )
      .orderBy(desc(workAssignments.createdAt)),
    db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          inArray(schoolModuleRecords.organizationId, targetOrgIds),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id)),
    db
      .select()
      .from(waitDutyRecords)
      .where(inArray(waitDutyRecords.organizationId, targetOrgIds))
      .orderBy(desc(waitDutyRecords.id)),
    db
      .select()
      .from(workItems)
      .where(
        and(
          eq(workItems.ownerType, "organization"),
          inArray(workItems.ownerOrganizationId, targetOrgIds),
          isNull(workItems.deletedAt),
        ),
      )
      .orderBy(desc(workItems.updatedAt)),
  ]);

  const activeAssignments = assignmentRows.filter(a => isAssignmentWritableNow(a, now));

  const groupsMap = new Map<string, RoleDiscoveryGroup>();
  const allItems: RoleDiscoveryItem[] = [];

  const ensureGroup = (
    rolePackId: AcceptedRolePackId,
    assignmentId: number | null,
  ): RoleDiscoveryGroup => {
    const key = `${rolePackId}:${assignmentId ?? "base"}`;
    let group = groupsMap.get(key);
    if (!group) {
      const pack = getRolePack(rolePackId) ?? ROLE_PACK_REGISTRY["teacher-general"];
      const versioned = getVersionedRoleStandardStatus(rolePackId);
      group = {
        rolePackId,
        titleAr: pack.titleAr,
        assignmentId,
        standardsStatus: {
          referenceStatus:
            versioned.validationStatus === "verified_official"
              ? "official"
              : "reference_unverified",
          sourceNoteAr: versioned.sourceNoteAr,
          version: versioned.version,
        },
        items: [],
      };
      groupsMap.set(key, group);
    }
    return group;
  };

  for (const membership of activeMemberships) {
    const orgId = membership.organizationId;
    const orgAssignments = activeAssignments.filter(a => a.organizationId === orgId);
    const assignmentSummaries: RoleDiscoveryAssignmentSummary[] = orgAssignments
      .filter(a => isValidRolePackId(a.rolePackId))
      .map(a => ({
        id: a.id,
        rolePackId: a.rolePackId as AcceptedRolePackId,
        rolePackTitleAr: getRolePack(a.rolePackId)?.titleAr ?? a.rolePackId,
        organizationId: orgId,
        organizationName: membership.orgName,
        writable: true,
        effectiveStatus: "active",
        endsAt: a.endsAt.toISOString(),
      }));

    // 1. Items from active explicit assignments
    for (const aSummary of assignmentSummaries) {
      const pack = getRolePack(aSummary.rolePackId) ?? ROLE_PACK_REGISTRY["teacher-general"];
      const group = ensureGroup(aSummary.rolePackId, aSummary.id);
      const allowedCodes = pack.moduleCodes;

      const matchingModules = moduleRows.filter(
        m =>
          m.organizationId === orgId &&
          !["BEH-CASE", "OBS-CHILD", "SPED-IEP"].includes(m.moduleCode) &&
          allowedCodes.includes(m.moduleCode) &&
          (m.assignmentId === aSummary.id || m.assigneeUserId === userId || m.creatorUserId === userId),
      );

      for (const m of matchingModules) {
        const meta = SCHOOL_MODULE_METADATA[m.moduleCode];
        const item: RoleDiscoveryItem = {
          id: `module:${m.id}`,
          sourceKind: "module_record",
          assignment: aSummary,
          rolePackId: aSummary.rolePackId,
          workType: meta?.workType ?? "module_record",
          moduleCode: m.moduleCode,
          title: m.title,
          titleAr: m.title,
          route: meta?.routePath ?? "/modules/leadership",
          routePath: meta?.routePath ?? "/modules/leadership",
          dueDate: m.dueDate ? m.dueDate.toISOString().slice(0, 10) : null,
          status: m.status,
          denominatorBadge: m.status === "approved" || m.status === "published" ? "1/1" : "0/1",
          priorityRank: 1,
        };
        group.items.push(item);
        allItems.push(item);
      }

      if (group.items.length === 0) {
        const primaryCode = allowedCodes[0] ?? "PRG-REPORT";
        const meta = SCHOOL_MODULE_METADATA[primaryCode];
        const fallbackItem: RoleDiscoveryItem = {
          id: `assignment:${aSummary.id}:${primaryCode}`,
          sourceKind: "assignment",
          assignment: aSummary,
          rolePackId: aSummary.rolePackId,
          workType: meta?.workType ?? "module_record",
          moduleCode: primaryCode,
          title: meta?.titleAr ?? aSummary.rolePackTitleAr,
          titleAr: meta?.titleAr ?? aSummary.rolePackTitleAr,
          route: meta?.routePath ?? "/work",
          routePath: meta?.routePath ?? "/work",
          dueDate: aSummary.endsAt.slice(0, 10),
          status: "pending",
          denominatorBadge: "0/1",
          priorityRank: 2,
        };
        group.items.push(fallbackItem);
        allItems.push(fallbackItem);
      }
    }

    // 2. Baseline membership role context (RBAC-strict: no WAIT-DUTY or LAB-INV for non-academic admins unless genuinely assigned)
    const baselinePackId = baselineRolePackForMembershipRole(membership.role);
    const hasBaselineAlready = assignmentSummaries.some(a => a.rolePackId === baselinePackId);
    if (!hasBaselineAlready) {
      const group = ensureGroup(baselinePackId, null);
      const pack = ROLE_PACK_REGISTRY[baselinePackId];

      // Only include baseline module codes that are explicitly safe for the role
      // Teacher baseline never auto-advertises WAIT-DUTY unless a real wait_duty_record exists;
      // Deputy-student / generic admin never sees WAIT-DUTY or LAB-INV unless assigned.
      const safeBaselineCodes = pack.moduleCodes.filter(code => {
        if (
          code === "WAIT-DUTY" ||
          code === "LAB-INV" ||
          code === "LRC-INV" ||
          code === "ADM-CORR" ||
          code === "BEH-CASE" ||
          code === "OBS-CHILD" ||
          code === "SPED-IEP"
        ) {
          return false;
        }
        return true;
      });

      const orgWorks = workRows.filter(
        w => w.ownerOrganizationId === orgId && w.creatorUserId === userId,
      );
      for (const w of orgWorks.slice(0, 5)) {
        if (isConfidentialMinorWork(w)) {
          const allowed = await canAccessConfidentialMinorWork(db, userId, w);
          if (!allowed) continue;
        }
        const modCode =
          typeof w.metadata?.module === "string" ? w.metadata.module : "PRG-REPORT";
        if (
          (modCode === "WAIT-DUTY" ||
            modCode === "LAB-INV" ||
            modCode === "LRC-INV" ||
            modCode === "ADM-CORR") &&
          !assignmentSummaries.some(a =>
            (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes(modCode),
          )
        ) {
          continue;
        }
        const meta = SCHOOL_MODULE_METADATA[modCode];
        const item: RoleDiscoveryItem = {
          id: `work:${w.id}`,
          sourceKind: "work_item",
          assignment: null,
          rolePackId: baselinePackId,
          workType: w.type === "portfolio" ? "portfolio" : "report",
          moduleCode: modCode,
          title: w.title,
          titleAr: w.title,
          route: w.type === "report" ? `/work/${w.id}/report` : `/work/${w.id}`,
          routePath: w.type === "report" ? `/work/${w.id}/report` : `/work/${w.id}`,
          dueDate: null,
          status: w.status,
          denominatorBadge: w.currentVersionNumber > 0 ? "1/1" : "0/1",
          priorityRank: 2,
        };
        group.items.push(item);
        allItems.push(item);
      }

      if (group.items.length === 0) {
        const defaultCode = safeBaselineCodes[0] ?? "PRG-REPORT";
        const meta = SCHOOL_MODULE_METADATA[defaultCode];
        const denominator =
          defaultCode === "TCH-EVID" || baselinePackId === "teacher-general" ? "0/11" : "0/1";
        const item: RoleDiscoveryItem = {
          id: `baseline:${orgId}:${baselinePackId}:${defaultCode}`,
          sourceKind: "baseline_role",
          assignment: null,
          rolePackId: baselinePackId,
          workType: meta?.workType ?? "report",
          moduleCode: defaultCode,
          title: meta?.titleAr ?? pack.titleAr,
          titleAr: meta?.titleAr ?? pack.titleAr,
          route: meta?.routePath ?? "/work",
          routePath: meta?.routePath ?? "/work",
          dueDate: null,
          status: "ready",
          denominatorBadge: denominator,
          priorityRank: 3,
        };
        group.items.push(item);
        allItems.push(item);
      }
    }

    // 3. Genuine assigned wait duties for this user in this org
    const userWaitDuties = waitDutyRows.filter(
      d =>
        d.organizationId === orgId &&
        (d.teacherUserId === userId || d.assignedByUserId === userId),
    );
    if (userWaitDuties.length > 0) {
      const targetPackId =
        assignmentSummaries.find(a =>
          (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes("WAIT-DUTY"),
        )?.rolePackId ?? baselinePackId;
      const group = ensureGroup(targetPackId, null);
      const submittedCount = userWaitDuties.filter(d => d.status !== "assigned").length;
      const duty = userWaitDuties[0]!;
      const item: RoleDiscoveryItem = {
        id: `wait:${duty.id}`,
        sourceKind: "wait_duty",
        assignment: null,
        rolePackId: targetPackId,
        workType: "module_record",
        moduleCode: "WAIT-DUTY",
        title: `حصة انتظار: ${duty.classroom} (${duty.dutyDate})`,
        titleAr: `حصة انتظار: ${duty.classroom} (${duty.dutyDate})`,
        route: "/modules/leadership?tab=wait-duty",
        routePath: "/modules/leadership?tab=wait-duty",
        dueDate: duty.dutyDate,
        status: duty.status,
        denominatorBadge: `${submittedCount}/${userWaitDuties.length}`,
        priorityRank: 1,
      };
      group.items.push(item);
      allItems.push(item);
    }

    // 3b. Hijri School Calendar Triggers (surfaced only inside active org memberships)
    const calBaselineAssignment = assignmentSummaries.find(a => a.rolePackId === baselinePackId);
    const calGroup = ensureGroup(
      baselinePackId,
      calBaselineAssignment ? calBaselineAssignment.id : null,
    );
    const orgWorksForUser = workRows.filter(
      w => w.ownerOrganizationId === orgId && w.creatorUserId === userId,
    );
    for (const trigger of HIJRI_SCHOOL_CALENDAR_TRIGGERS) {
      const calId = `calendar:${orgId}:${trigger.id}`;
      if (allItems.some(existing => existing.id === calId)) continue;
      const matched = orgWorksForUser.some(
        w => w.title.includes(trigger.label) || w.title.includes(trigger.suggestedTitle),
      );
      const matchedWorksCount = matched ? 1 : 0;
      const route = `/work?prefillTitle=${encodeURIComponent(trigger.suggestedTitle)}`;
      const item: RoleDiscoveryItem = {
        id: calId,
        sourceKind: "calendar_trigger",
        assignment: null,
        rolePackId: calGroup.rolePackId,
        workType: "report",
        moduleCode: "PRG-REPORT",
        title: trigger.label,
        titleAr: `${trigger.seasonBadge}: ${trigger.label}`,
        route,
        routePath: "/work",
        dueDate: null,
        status: matched ? "active" : "suggested",
        denominatorBadge: `${matchedWorksCount}/1`,
        priorityRank: 3,
      };
      calGroup.items.push(item);
      allItems.push(item);
    }

    // 4. Registered external providers (for M7a-2 `#13` & M7b)
    for (const provider of registeredProviders) {
      const extra = await provider({
        userId,
        organizationId: orgId,
        membershipRole: membership.role,
        assignments: assignmentSummaries,
      });
      for (const item of extra) {
        if (allItems.some(existing => existing.id === item.id)) continue;
        const group = ensureGroup(item.rolePackId, item.assignment?.id ?? null);
        group.items.push(item);
        allItems.push(item);
      }
    }
  }

  return {
    groups: Array.from(groupsMap.values()),
    items: allItems,
  };
}

export async function getPrincipalControlEntries(
  userId: number,
  organizationId?: number,
): Promise<{ organizationId: number | null; sections: PrincipalControlEntry[] }> {
  const db = await getDb();
  const formatCountLabel = (num: number, total: number) =>
    total > 0 ? `${num}/${total}` : "غير محسوبة";

  const buildSections = (counts: {
    seCycles: number;
    seFrozen: number;
    openActions: number;
    totalActions: number;
    opPlansOpen: number;
    opPlans: number;
    activeAssignments: number;
    totalAssignments: number;
    minutesApproved: number;
    minutesTotal: number;
    followupOpen: number;
    followupTotal: number;
  }): PrincipalControlEntry[] => [
    {
      key: "self_evaluation",
      title: "التقويم الذاتي",
      route: "/self-evaluation",
      countLabel: formatCountLabel(counts.seFrozen, counts.seCycles),
      openCount: counts.seCycles - counts.seFrozen,
      totalCount: counts.seCycles,
    },
    {
      key: "improvement_plan",
      title: "خطة التحسين",
      route: "/self-evaluation#improvement",
      countLabel: formatCountLabel(counts.openActions, counts.totalActions),
      openCount: counts.openActions,
      totalCount: counts.totalActions,
    },
    {
      key: "operational_plan",
      title: "الخطة التشغيلية",
      route: "/modules/leadership?tab=operate",
      countLabel: formatCountLabel(counts.opPlansOpen, counts.opPlans),
      openCount: counts.opPlansOpen,
      totalCount: counts.opPlans,
    },
    {
      key: "assignments",
      title: "التكليفات",
      route: "/account",
      countLabel: formatCountLabel(counts.activeAssignments, counts.totalAssignments),
      openCount: counts.activeAssignments,
      totalCount: counts.totalAssignments,
    },
    {
      key: "committees_minutes",
      title: "اللجان والمحاضر",
      route: "/modules/leadership?tab=minutes",
      countLabel: formatCountLabel(counts.minutesApproved, counts.minutesTotal),
      openCount: counts.minutesTotal - counts.minutesApproved,
      totalCount: counts.minutesTotal,
    },
    {
      key: "execution_followup",
      title: "متابعة التنفيذ",
      route: "/reviews",
      countLabel: formatCountLabel(counts.followupOpen, counts.followupTotal),
      openCount: counts.followupOpen,
      totalCount: counts.followupTotal,
    },
  ];

  if (!db) {
    return {
      organizationId: null,
      sections: [],
    };
  }

  const memberOrgs = await db
    .select({
      organizationId: memberships.organizationId,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
        organizationId !== undefined ? eq(memberships.organizationId, organizationId) : undefined,
      ),
    );

  if (memberOrgs.length === 0) {
    return {
      organizationId: null,
      sections: [],
    };
  }

  let primaryOrg = memberOrgs.find(m => m.role === "owner" || m.role === "admin");
  if (!primaryOrg) {
    const nowMs = Date.now();
    const candidateOrgIds = memberOrgs.map(m => m.organizationId);
    const principalAssigns = await db
      .select({
        organizationId: workAssignments.organizationId,
        startsAt: workAssignments.startsAt,
        endsAt: workAssignments.endsAt,
      })
      .from(workAssignments)
      .where(
        and(
          eq(workAssignments.assigneeUserId, userId),
          inArray(workAssignments.organizationId, candidateOrgIds),
          eq(workAssignments.rolePackId, "principal"),
          eq(workAssignments.status, "active"),
        ),
      );
    const nowDate = new Date(nowMs);
    const activePrincipalOrgIds = new Set(
      principalAssigns
        .filter(a =>
          isAssignmentWritableNow({ status: "active", startsAt: a.startsAt, endsAt: a.endsAt }, nowDate),
        )
        .map(a => a.organizationId),
    );
    primaryOrg = memberOrgs.find(m => activePrincipalOrgIds.has(m.organizationId));
  }

  if (!primaryOrg) {
    return {
      organizationId: null,
      sections: [],
    };
  }

  const orgId = primaryOrg.organizationId;
  const [orgWorks, orgModules, orgAssignments] = await Promise.all([
    db
      .select()
      .from(workItems)
      .where(and(eq(workItems.ownerOrganizationId, orgId), isNull(workItems.deletedAt))),
    db
      .select()
      .from(schoolModuleRecords)
      .where(and(eq(schoolModuleRecords.organizationId, orgId), isNull(schoolModuleRecords.deletedAt))),
    db
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.organizationId, orgId)),
  ]);

  const seWorks = orgWorks.filter(w => w.metadata?.module === "self_evaluation");
  let totalActions = 0;
  let openActions = 0;
  if (seWorks.length > 0) {
    const seBlocks = await db
      .select({ data: contentBlocks.data })
      .from(contentBlocks)
      .where(
        and(
          inArray(contentBlocks.workItemId, seWorks.map(w => w.id)),
          eq(contentBlocks.blockType, "self_evaluation_cycle"),
        ),
      );
    for (const blk of seBlocks) {
      const data =
        blk.data && typeof blk.data === "object"
          ? (blk.data as Record<string, unknown>)
          : null;
      const actions = Array.isArray(data?.improvementActions)
        ? data.improvementActions
        : [];
      for (const act of actions) {
        if (!act || typeof act !== "object") continue;
        totalActions += 1;
        const st = (act as Record<string, unknown>).status;
        if (st !== "closed") openActions += 1;
      }
    }
  }

  const opPlans = orgModules.filter(m => m.moduleCode === "SCH-OPERATE");
  const opPlansOpen = opPlans.filter(
    m => !["approved", "published", "closed", "archived"].includes(m.status),
  ).length;
  const minutes = orgModules.filter(m => m.moduleCode === "MTG-MINUTES");
  const nowDate2 = new Date();
  const activeAssigns = orgAssignments.filter(a => isAssignmentWritableNow(a, nowDate2));
  const openWorks = orgWorks.filter(w => w.status === "draft" || w.status === "in_review");

  return {
    organizationId: orgId,
    sections: buildSections({
      seCycles: seWorks.length,
      seFrozen: seWorks.filter(w => w.currentVersionNumber > 0).length,
      openActions,
      totalActions,
      opPlansOpen,
      opPlans: opPlans.length,
      activeAssignments: activeAssigns.length,
      totalAssignments: orgAssignments.length,
      minutesApproved: minutes.filter(m => m.status === "approved").length,
      minutesTotal: minutes.length,
      followupOpen: openWorks.length,
      followupTotal: orgWorks.length,
    }),
  };
}

const TEAM_CONFIDENTIAL_MINOR_CODES = new Set([
  "BEH-CASE",
  "OBS-CHILD",
  "SPED-IEP",
  "HEALTH-NOTICE",
]);

export async function getRoleDiscoveryTeams(
  userId: number,
  organizationId?: number,
): Promise<{ teams: RoleDiscoveryTeamEntry[] }> {
  const db = await getDb();
  if (!db) return { teams: [] };

  const activeMemberships = await db
    .select({
      organizationId: memberships.organizationId,
      role: memberships.role,
      orgName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
        organizationId !== undefined
          ? eq(memberships.organizationId, organizationId)
          : undefined,
      ),
    );

  if (activeMemberships.length === 0) {
    return { teams: [] };
  }

  const targetOrgIds = activeMemberships.map(m => m.organizationId);
  const nowMs = Date.now();
  const [assignmentRows, discoveriesByOrg] = await Promise.all([
    db
      .select()
      .from(workAssignments)
      .where(
        and(
          eq(workAssignments.assigneeUserId, userId),
          inArray(workAssignments.organizationId, targetOrgIds),
          eq(workAssignments.status, "active"),
        ),
      ),
    Promise.all(
      activeMemberships.map(async m => ({
        orgId: m.organizationId,
        discovery: await getRoleDiscoveryItems(userId, m.organizationId),
      })),
    ),
  ]);
  const discoveryByOrg = new Map(discoveriesByOrg.map(d => [d.orgId, d.discovery]));

  const nowTeamsDate = new Date(nowMs);
  const activeAssignments = assignmentRows.filter(a => isAssignmentWritableNow(a, nowTeamsDate));

  const teams: RoleDiscoveryTeamEntry[] = [];
  for (const membership of activeMemberships) {
    const orgId = membership.organizationId;
    const orgDiscovery = discoveryByOrg.get(orgId) ?? { groups: [], items: [] };
    const isOwner = membership.role === "owner";
    const effectivePacks = new Set<string>([
      baselineRolePackForMembershipRole(membership.role),
      ...activeAssignments
        .filter(a => a.organizationId === orgId && isValidRolePackId(a.rolePackId))
        .map(a => a.rolePackId),
    ]);

    for (const team of TEAM_PACK_LIST) {
      const isLead = isOwner || team.leadRolePacks.some(p => effectivePacks.has(p));
      const isMember = isLead || team.memberRolePacks.some(p => effectivePacks.has(p));
      if (!isMember) continue;

      const teamItems = orgDiscovery.items.filter(item => {
        if (TEAM_CONFIDENTIAL_MINOR_CODES.has(item.moduleCode)) return false;
        if (!team.moduleCodes.includes(item.moduleCode)) return false;
        if (item.assignment && item.assignment.organizationId !== orgId) return false;
        return true;
      });

      const openCount = teamItems.filter(
        i => !["approved", "published", "closed", "archived"].includes(i.status),
      ).length;
      const doneCount = teamItems.length - openCount;

      teams.push({
        teamId: team.id,
        code: team.code,
        titleAr: team.titleAr,
        descriptionAr: team.descriptionAr,
        route: team.route,
        organizationId: orgId,
        organizationName: membership.orgName,
        isLead,
        ownerBoundaryAr: team.ownerBoundaryAr,
        moduleCodes: [...team.moduleCodes],
        itemCount: teamItems.length,
        openCount,
        denominatorBadge:
          teamItems.length > 0 ? `${doneCount}/${teamItems.length}` : "غير محسوبة",
        ...(team.id === "team-safety-awareness"
          ? {
              pdplAggregateNote:
                "تُعرض الإجماليات المجمعة فقط وفق ضوابط PDPL دون كشف أي حالات سرية للقاصرين.",
            }
          : {}),
        items: teamItems,
      });
    }
  }

  return { teams };
}
