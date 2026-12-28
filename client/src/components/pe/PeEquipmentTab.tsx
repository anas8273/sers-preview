/**
 * Tab 4 — عهدة الأدوات الرياضية (`PE-INV`)
 * - Equipment custody catalog presets (`PE-GEAR-01`..`PE-GEAR-10`) & custom item entry
 * - Condition & damage/loss log (`good`, `damaged`, `lost`, `replaced`) with inline audit note updates
 */
import { useState } from "react";
import {
  AlertTriangle,
  Package,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PE_EQUIPMENT_CATALOG_PRESETS,
  PE_EQUIPMENT_CATEGORIES,
  PE_EQUIPMENT_CATEGORY_LABELS_AR,
  PE_EQUIPMENT_STATUSES,
  PE_EQUIPMENT_STATUS_LABELS_AR,
  type PeEquipmentCategory,
  type PeEquipmentStatus,
} from "@shared/pe-sports-contracts";
import {
  PE_EQUIPMENT_STATUS_TONES,
  formatPeCount,
  formatPeDateAr,
  formatPeNumber,
} from "./pe-formatters";
import type { PeEquipmentItemView } from "./pe-ui-types";

export interface PeEquipmentTabProps {
  items: PeEquipmentItemView[];
  numeralMode: NumeralMode;
  isAddingItem?: boolean;
  updatingItemId?: number | null;
  onAddEquipmentItem: (input: {
    itemCode: string;
    itemNameAr: string;
    category: PeEquipmentCategory;
    quantityTotal: number;
    minStockThreshold: number;
    storageLocationAr: string;
    custodianNameAr?: string;
  }) => void | Promise<void>;
  onUpdateEquipmentStatus: (input: {
    equipmentId: number;
    conditionStatus: PeEquipmentStatus;
    quantityAvailable?: number;
    auditNoteAr?: string;
  }) => void | Promise<void>;
}

export function PeEquipmentTab({
  items,
  numeralMode,
  isAddingItem = false,
  updatingItemId = null,
  onAddEquipmentItem,
  onUpdateEquipmentStatus,
}: PeEquipmentTabProps) {
  const [itemCode, setItemCode] = useState("PE-GEAR-01");
  const [itemNameAr, setItemNameAr] = useState("كرة قدم مدرسية مقاس 5 معتمدة");
  const [category, setCategory] = useState<PeEquipmentCategory>("balls");
  const [quantityTotal, setQuantityTotal] = useState(12);
  const [minStockThreshold, setMinStockThreshold] = useState(6);
  const [storageLocationAr, setStorageLocationAr] = useState("مستودع التربية البدنية");
  const [custodianNameAr, setCustodianNameAr] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | PeEquipmentStatus>("all");

  const [auditNotes, setAuditNotes] = useState<Record<number, string>>({});

  const filteredItems =
    statusFilter === "all"
      ? items
      : items.filter((item) => item.conditionStatus === statusFilter);

  const damagedOrLostCount = items.filter(
    (i) => i.conditionStatus === "damaged" || i.conditionStatus === "lost",
  ).length;

  function applyPreset(code: string) {
    const preset = PE_EQUIPMENT_CATALOG_PRESETS.find((p) => p.code === code);
    if (!preset) return;
    setItemCode(preset.code);
    setItemNameAr(preset.nameAr);
    setCategory(preset.category);
    setQuantityTotal(preset.defaultMinQty);
    setMinStockThreshold(Math.max(1, Math.floor(preset.defaultMinQty / 2)));
  }

  function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!itemCode.trim() || !itemNameAr.trim()) return;
    void onAddEquipmentItem({
      itemCode: itemCode.trim(),
      itemNameAr: itemNameAr.trim(),
      category,
      quantityTotal: Math.max(1, Number(quantityTotal) || 1),
      minStockThreshold: Math.max(0, Number(minStockThreshold) || 0),
      storageLocationAr: storageLocationAr.trim() || "مستودع التربية البدنية",
      custodianNameAr: custodianNameAr.trim() || undefined,
    });
  }

  return (
    <div className="space-y-6" data-testid="pe-equipment-tab">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                عهدة الأدوات والتجهيزات الرياضية (PE-INV) وسجل التلف والفقد
              </h2>
              <p className="text-xs text-slate-600">
                توثيق أرصدة الأدوات الرياضية وموقع حفظها وتحديث حالة السلامة أو التلف أو الفقد أو الاستبدال بسجل تدقيق موثّق.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
              {formatPeCount(items.length, "item", numeralMode)}
            </span>
            {damagedOrLostCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                {formatPeNumber(damagedOrLostCount, numeralMode)} تالف / مفقود
              </span>
            )}
          </div>
        </div>

        {/* Preset Quick Selector */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="أصناف عهدة رياضية جاهزة">
          {PE_EQUIPMENT_CATALOG_PRESETS.slice(0, 6).map((preset) => (
            <button
              key={preset.code}
              type="button"
              onClick={() => applyPreset(preset.code)}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 hover:border-[#0D5C46]/50 hover:bg-emerald-50 hover:text-[#0D5C46]"
            >
              <span className="font-mono text-[10px] text-[#0D5C46]">{preset.code}</span>
              <span>{preset.nameAr}</span>
            </button>
          ))}
        </div>

        {/* Add Equipment Form */}
        <form
          onSubmit={handleAddSubmit}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">رمز الصنف</span>
            <input
              type="text"
              required
              value={itemCode}
              onChange={(e) => setItemCode(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-700">اسم الأداة الرياضية</span>
            <input
              type="text"
              required
              value={itemNameAr}
              onChange={(e) => setItemNameAr(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">التصنيف</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as PeEquipmentCategory)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              {PE_EQUIPMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PE_EQUIPMENT_CATEGORY_LABELS_AR[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">الكمية الإجمالية</span>
            <input
              type="number"
              min={1}
              required
              value={quantityTotal}
              onChange={(e) => setQuantityTotal(Math.max(1, Number(e.target.value) || 1))}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">الحد الأدنى للتنبيه</span>
            <input
              type="number"
              min={0}
              value={minStockThreshold}
              onChange={(e) => setMinStockThreshold(Math.max(0, Number(e.target.value) || 0))}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">موقع الحفظ</span>
            <input
              type="text"
              value={storageLocationAr}
              onChange={(e) => setStorageLocationAr(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">أمين العهدة (اختياري)</span>
            <input
              type="text"
              value={custodianNameAr}
              onChange={(e) => setCustodianNameAr(e.target.value)}
              placeholder="اسم معلم التربية البدنية"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
            <button
              type="submit"
              disabled={isAddingItem || !itemNameAr.trim()}
              data-testid="add-equipment-btn"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isAddingItem ? "جارٍ الإضافة..." : "إضافة للعهدة (PE-INV)"}
            </button>
          </div>
        </form>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية العهدة حسب الحالة">
          {(["all", ...PE_EQUIPMENT_STATUSES] as const).map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(status)}
                className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${
                  active
                    ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {status === "all" ? "جميع الأصناف" : PE_EQUIPMENT_STATUS_LABELS_AR[status]}
              </button>
            );
          })}
        </div>

        {/* Custody Table */}
        <div
          tabIndex={0}
          role="region"
          aria-label="جدول عهدة الأدوات الرياضية وحالة التلف والفقد"
          className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
        >
          <table
            className="w-full min-w-[740px] border-collapse text-right text-xs"
            data-testid="pe-equipment-table"
          >
            <caption className="sr-only">عهدة الأدوات الرياضية وتحديث حالات التلف والفقد والاستبدال</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr className="border-b border-slate-200">
                <th scope="col" className="px-3 py-2.5 font-black">الصنف والتصنيف</th>
                <th scope="col" className="px-3 py-2.5 font-black">المتاح / الإجمالي</th>
                <th scope="col" className="px-3 py-2.5 font-black">الحالة الراهنة</th>
                <th scope="col" className="px-3 py-2.5 font-black">الموقع والعهدة</th>
                <th scope="col" className="px-3 py-2.5 font-black">تحديث التلف / الفقد / الاستبدال</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    لا توجد أصناف عهدة مطابقة حاليًا.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isLowStock = item.quantityAvailable <= item.minStockThreshold;
                  const note = auditNotes[item.id] ?? "";
                  const busy = updatingItemId === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <th scope="row" className="px-3 py-3">
                        <span className="font-mono text-[10px] font-black text-[#0D5C46]">
                          {item.itemCode}
                        </span>
                        <p className="font-black text-slate-950">{item.itemNameAr}</p>
                        <p className="text-[11px] font-medium text-slate-500">
                          {PE_EQUIPMENT_CATEGORY_LABELS_AR[item.category]}
                        </p>
                      </th>
                      <td className="px-3 py-3 tabular-nums">
                        <span className="font-black text-slate-950">
                          {formatPeNumber(item.quantityAvailable, numeralMode)} /{" "}
                          {formatPeNumber(item.quantityTotal, numeralMode)}
                        </span>
                        {isLowStock && (
                          <span className="mr-1.5 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-950">
                            رصيد منخفض
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PE_EQUIPMENT_STATUS_TONES[item.conditionStatus]}`}
                        >
                          {PE_EQUIPMENT_STATUS_LABELS_AR[item.conditionStatus]}
                        </span>
                        {item.lastAuditNoteAr && (
                          <p className="mt-1 text-[10px] text-slate-600">{item.lastAuditNoteAr}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        <p className="font-bold">{item.storageLocationAr}</p>
                        {item.custodianNameAr && (
                          <p className="text-[11px] text-slate-500">{item.custodianNameAr}</p>
                        )}
                        <p className="text-[10px] text-slate-400">
                          {formatPeDateAr(item.updatedAtIso, numeralMode)}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            aria-label={`ملاحظة تدقيق ${item.itemNameAr}`}
                            value={note}
                            onChange={(e) =>
                              setAuditNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder="ملاحظة محضر التلف / الفقد (اختياري)..."
                            className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-[11px] text-slate-900"
                          />
                          <div className="flex flex-wrap gap-1">
                            {PE_EQUIPMENT_STATUSES.map((nextStatus) => (
                              <button
                                key={nextStatus}
                                type="button"
                                disabled={busy || item.conditionStatus === nextStatus}
                                onClick={() =>
                                  void onUpdateEquipmentStatus({
                                    equipmentId: item.id,
                                    conditionStatus: nextStatus,
                                    auditNoteAr: note.trim() || undefined,
                                  })
                                }
                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-800 hover:border-[#0D5C46] hover:bg-emerald-50 disabled:opacity-40"
                              >
                                <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                                {nextStatus === "good"
                                  ? "سليمة"
                                  : nextStatus === "damaged"
                                    ? "تلف"
                                    : nextStatus === "lost"
                                      ? "فقد"
                                      : "استبدال"}
                              </button>
                            ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
