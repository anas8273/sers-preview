import { SCOPE_BOUNDARIES } from "./scope-boundaries";

export type CatalogHonestStatus =
  | "cloud_saved"
  | "local_tool"
  | "store_pending_o001"
  | "planned"
  | "excluded";

export type CatalogStatusMeta = {
  label: string;
  description: string;
  className: string;
  executable: boolean;
};

export const CATALOG_HONEST_STATUSES: readonly CatalogHonestStatus[] = [
  "cloud_saved",
  "local_tool",
  "store_pending_o001",
  "planned",
  "excluded",
] as const;

export const CATALOG_HONEST_META: Readonly<Record<CatalogHonestStatus, CatalogStatusMeta>> = {
  cloud_saved: {
    label: "سحابي محفوظ",
    description: "محفوظ في مساحتك السحابية مع مراجعة ونسخ ثابتة وتصدير",
    className: "bg-blue-50 text-blue-700 border-blue-200",
    executable: true,
  },
  local_tool: {
    label: "أداة محلية",
    description: "تعمل محليًا على جهازك مع مزامنة سحابية تلقائية لأدواتك السريعة (1-1، 4-1، 5-1، 8-1..8-4، 9-1، وأدوات القسم 12)",
    className: "bg-slate-100 text-slate-700 border-slate-200",
    executable: true,
  },
  store_pending_o001: {
    label: "متجر قادم - يتطلب قرار O001",
    description: "عنصر كتالوج قادم بانتظار اعتماد مزود الدفع O001",
    className: "bg-amber-50 text-amber-800 border-amber-200",
    executable: false,
  },
  planned: {
    label: "مخطط",
    description: "مخطط للتطوير المستقبلي — لا يوجد فتح منشور بعد",
    className: "bg-gray-100 text-gray-600 border-gray-200",
    executable: false,
  },
  excluded: {
    label: "مستبعد",
    description: "مستبعد ضمن حدود النطاق المعتمدة (ADJ-01 / ADJ-07)",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    executable: false,
  },
};

const ADJ01_IDS = new Set<string>(SCOPE_BOUNDARIES["ADJ-01"].affectedCatalogIds);
const ADJ07_IDS = new Set<string>(SCOPE_BOUNDARIES["ADJ-07"].affectedCatalogIds);

export function resolveCatalogCardStatus(
  sectionId: string,
  service: { id: string; mode: string; comingSoon?: boolean },
  hasEntryRoute: boolean,
): CatalogHonestStatus {
  if (ADJ07_IDS.has(service.id) || ADJ01_IDS.has(service.id)) {
    return "excluded";
  }
  if (service.mode === "store") {
    return "store_pending_o001";
  }
  if (service.comingSoon || !hasEntryRoute) {
    return "planned";
  }
  if (sectionId === "3") {
    return "cloud_saved";
  }
  return "local_tool";
}

/**
 * Strips internal audit/governance tracking codes (O001, O007, O008, O009,
 * ADJ-01..07, A25, A34, A45, A52, A57, V07, V12, DIAG-PAIR, NAFS-PLAN) from
 * user-facing Arabic UI copy so internal QA identifiers never leak to end users.
 */
export function stripInternalAuditCodes(text: string): string {
  return text
    .replace(/\s*\(\s*(?:(?:O0\d\d|ADJ-\d+|A\d\d|V\d\d|DIAG-PAIR|NAFS-PLAN|CERT-BATCH|ShareGrant)\s*(?:\/|-|—|,)?\s*)+\)/gi, "")
    .replace(/\s*[—–-]\s*(?:O0\d\d|ADJ-\d+|A\d\d|V\d\d)\b/gi, "")
    .replace(/\b(?:O0\d\d|ADJ-\d+)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([:،.])/g, "$1")
    .trim();
}

export const USER_FACING_CATALOG_META: Readonly<Record<CatalogHonestStatus, CatalogStatusMeta>> = {
  cloud_saved: CATALOG_HONEST_META.cloud_saved,
  local_tool: {
    ...CATALOG_HONEST_META.local_tool,
    description: "تعمل محليًا على جهازك مع مزامنة سحابية تلقائية لأدواتك السريعة",
  },
  store_pending_o001: {
    label: "قريبًا في المتجر",
    description: "عنصر كتالوج قادم ضمن المتجر عند تفعيل الخدمة",
    className: "bg-amber-50 text-amber-800 border-amber-200",
    executable: false,
  },
  planned: CATALOG_HONEST_META.planned,
  excluded: {
    label: "خارج النطاق",
    description: "خارج نطاق الإصدار الحالي وفق ضوابط الخصوصية والتكامل المعتمدة",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    executable: false,
  },
};

export function resolveUserFacingCatalogBoundaryNote(serviceId: string): string | undefined {
  if (ADJ07_IDS.has(serviceId)) {
    return "غير متاح: لا يُسمح بالسحب الآلي أو التكامل غير المصرح به مع المنصات الخارجية";
  }
  if (ADJ01_IDS.has(serviceId)) {
    return "خارج نطاق الإصدار الحالي";
  }
  return undefined;
}

export function resolveUserFacingSectionStatus(
  section: {
    id: string;
    comingSoon?: boolean;
    services: ReadonlyArray<{ id: string; mode: string; comingSoon?: boolean }>;
  },
  hasSectionRoute: boolean,
): {
  primaryStatus: CatalogHonestStatus;
  label: string;
  className: string;
} {
  const resolved = resolveSectionHonestStatus(section, hasSectionRoute);
  if (resolved.primaryStatus === "store_pending_o001") {
    return { ...resolved, label: USER_FACING_CATALOG_META.store_pending_o001.label };
  }
  if (resolved.primaryStatus === "excluded") {
    return { ...resolved, label: USER_FACING_CATALOG_META.excluded.label };
  }
  return { ...resolved, label: stripInternalAuditCodes(resolved.label) };
}

export function resolveCatalogBoundaryNote(serviceId: string): string | undefined {
  if (ADJ07_IDS.has(serviceId)) {
    return "محجوب وفق ADJ-07 — لا يوجد فتح منشور";
  }
  if (ADJ01_IDS.has(serviceId)) {
    return "مستبعد وفق ADJ-01 — خارج نطاق الإصدار الحالي";
  }
  return undefined;
}

export function resolveSectionHonestStatus(section: {
  id: string;
  comingSoon?: boolean;
  services: ReadonlyArray<{ id: string; mode: string; comingSoon?: boolean }>;
}, hasSectionRoute: boolean): {
  primaryStatus: CatalogHonestStatus;
  label: string;
  className: string;
} {
  const statuses = section.services.map(service =>
    resolveCatalogCardStatus(section.id, service, hasSectionRoute && !service.comingSoon && service.mode !== "store"),
  );
  const hasCloud = statuses.includes("cloud_saved");
  const hasLocal = statuses.includes("local_tool");
  const hasExcluded = statuses.includes("excluded");
  const hasStore = statuses.includes("store_pending_o001");

  if (section.id === "1" || section.id === "8") {
    return {
      primaryStatus: "local_tool",
      label: "أداة محلية (مرتبط جزئياً)",
      className: CATALOG_HONEST_META.local_tool.className,
    };
  }
  if (hasCloud) {
    return {
      primaryStatus: "cloud_saved",
      label: CATALOG_HONEST_META.cloud_saved.label,
      className: CATALOG_HONEST_META.cloud_saved.className,
    };
  }
  if (hasLocal) {
    return {
      primaryStatus: "local_tool",
      label: CATALOG_HONEST_META.local_tool.label,
      className: CATALOG_HONEST_META.local_tool.className,
    };
  }
  if (hasExcluded && hasStore) {
    return {
      primaryStatus: "excluded",
      label: "مستبعد / متجر O001",
      className: CATALOG_HONEST_META.excluded.className,
    };
  }
  if (section.comingSoon || (statuses.includes("planned") && hasExcluded)) {
    return {
      primaryStatus: "planned",
      label:
        section.id === "12" && hasExcluded
          ? "مخطط (12-6 مستبعد)"
          : statuses.includes("planned") && hasExcluded
            ? "مخطط / مستبعد"
            : CATALOG_HONEST_META.planned.label,
      className: CATALOG_HONEST_META.planned.className,
    };
  }
  if (hasExcluded) {
    return {
      primaryStatus: "excluded",
      label: CATALOG_HONEST_META.excluded.label,
      className: CATALOG_HONEST_META.excluded.className,
    };
  }
  if (hasStore) {
    return {
      primaryStatus: "store_pending_o001",
      label: CATALOG_HONEST_META.store_pending_o001.label,
      className: CATALOG_HONEST_META.store_pending_o001.className,
    };
  }
  return {
    primaryStatus: "planned",
    label: CATALOG_HONEST_META.planned.label,
    className: CATALOG_HONEST_META.planned.className,
  };
}
