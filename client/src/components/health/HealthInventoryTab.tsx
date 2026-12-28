/**
 * Tab 5 — جرد العيادة (HLT-INV)
 * - Batch expiry tracking with visual status chips (valid / expiring <=30d / expired locked)
 * - Clear visual lock + explicit `409 CONFLICT` error handling on expired batches
 * - Add item, restock batch, dispense valid batch, and dispose expired batch controls
 */
import { useState } from "react";
import {
  AlertOctagon,
  Ban,
  CheckCircle2,
  Lock,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { isHealthBatchExpired } from "@shared/school-health-contracts";
import {
  classifyBatchExpiry,
  formatHealthCount,
  formatHealthDateAr,
  formatHealthNumber,
} from "./health-formatters";
import type { HealthInventoryItemView } from "./health-ui-types";

export interface HealthInventoryTabProps {
  items: HealthInventoryItemView[];
  numeralMode: NumeralMode;
  expiryConflictError?: string | null;
  isAddingItem?: boolean;
  busyItemId?: number | null;
  onDismissConflictError?: () => void;
  onAddItem: (input: {
    itemNameAr: string;
    skuCode: string;
    unitLabelAr: string;
    minStockThreshold: number;
    locationLabel?: string;
    initialBatchNo: string;
    initialQty: number;
    initialExpiryDate: string;
  }) => Promise<void> | void;
  onRestockItem: (input: {
    itemId: number;
    batchNo: string;
    qty: number;
    expiryDate: string;
  }) => Promise<void> | void;
  onDispenseItem: (input: {
    itemId: number;
    batchNo: string;
    qty: number;
    reasonAr?: string;
  }) => Promise<void> | void;
  onDisposeExpiredBatch?: (input: {
    itemId: number;
    batchNo: string;
    qty: number;
    expiryDate: string;
  }) => Promise<void> | void;
}

export function HealthInventoryTab({
  items,
  numeralMode,
  expiryConflictError = null,
  isAddingItem = false,
  busyItemId = null,
  onDismissConflictError,
  onAddItem,
  onRestockItem,
  onDispenseItem,
  onDisposeExpiredBatch,
}: HealthInventoryTabProps) {
  const [itemNameAr, setItemNameAr] = useState("");
  const [skuCode, setSkuCode] = useState("HLT-FA-001");
  const [unitLabelAr, setUnitLabelAr] = useState("عبوة");
  const [minStockThreshold, setMinStockThreshold] = useState(5);
  const [locationLabel, setLocationLabel] = useState("خزانة الإسعاف الرئيسية — العيادة");
  const [initialBatchNo, setInitialBatchNo] = useState("B-1448-01");
  const [initialQty, setInitialQty] = useState(10);
  const [initialExpiryDate, setInitialExpiryDate] = useState("2027-06-30");

  const [restockTargetId, setRestockTargetId] = useState<number | null>(null);
  const [restockBatchNo, setRestockBatchNo] = useState("B-1448-02");
  const [restockQty, setRestockQty] = useState(10);
  const [restockExpiryDate, setRestockExpiryDate] = useState("2027-12-31");

  const [dispenseQtyMap, setDispenseQtyMap] = useState<Record<string, number>>({});

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!itemNameAr.trim() || !initialBatchNo.trim() || !initialExpiryDate) return;
    await onAddItem({
      itemNameAr: itemNameAr.trim(),
      skuCode: skuCode.trim() || "HLT-ITEM",
      unitLabelAr: unitLabelAr.trim() || "عبوة",
      minStockThreshold,
      locationLabel: locationLabel.trim() || undefined,
      initialBatchNo: initialBatchNo.trim(),
      initialQty,
      initialExpiryDate,
    });
    setItemNameAr("");
  }

  return (
    <div className="space-y-6" data-testid="health-inventory-tab">
      {/* 409 CONFLICT Expired Batch Lock Alert Banner */}
      {expiryConflictError && (
        <div
          role="alert"
          data-testid="hlt-inv-409-conflict-banner"
          className="flex flex-col gap-3 rounded-2xl border-2 border-rose-400 bg-rose-50 p-4 text-xs text-rose-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-black">
                قفل أمان الصلاحية — رفض صرف دفعة منتهية (409 CONFLICT)
              </p>
              <p className="mt-1 leading-6 font-semibold">{expiryConflictError}</p>
            </div>
          </div>
          {onDismissConflictError && (
            <button
              type="button"
              onClick={onDismissConflictError}
              className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-900 hover:bg-rose-100"
            >
              إغلاق التنبيه
            </button>
          )}
        </div>
      )}

      {/* Add Inventory Item Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackagePlus className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">
              إضافة صنف جديد إلى جرد العيادة والإسعافات (HLT-INV)
            </h2>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900">
            قفل تلقائي 409 للدفعات المنتهية
          </span>
        </div>

        <form onSubmit={(e) => void handleAdd(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            اسم المستلزم أو الدواء الإسعافي
            <input
              type="text"
              required
              value={itemNameAr}
              onChange={(e) => setItemNameAr(e.target.value)}
              placeholder="مثال: محلول مطهر للجروح / شاش معقم / لاصقات طبية"
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            رمز الصنف (SKU)
            <input
              type="text"
              required
              value={skuCode}
              onChange={(e) => setSkuCode(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            وحدة القياس
            <input
              type="text"
              value={unitLabelAr}
              onChange={(e) => setUnitLabelAr(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            رقم الدفعة الأولى
            <input
              type="text"
              required
              value={initialBatchNo}
              onChange={(e) => setInitialBatchNo(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الكمية الأولية
            <input
              type="number"
              min={1}
              required
              value={initialQty}
              onChange={(e) => setInitialQty(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            تاريخ انتهاء الصلاحية
            <input
              type="date"
              required
              value={initialExpiryDate}
              onChange={(e) => setInitialExpiryDate(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الحد الأدنى للتنبيه
            <input
              type="number"
              min={0}
              value={minStockThreshold}
              onChange={(e) => setMinStockThreshold(Math.max(0, Number(e.target.value) || 0))}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <label className="text-xs font-bold text-slate-700 sm:col-span-2 lg:col-span-3">
            موقع الحفظ داخل المدرسة
            <input
              type="text"
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isAddingItem}
              data-testid="add-hlt-inv-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-sm hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isAddingItem ? "جارٍ الإضافة..." : "إضافة للجرد"}
            </button>
          </div>
        </form>
      </section>

      {/* Inventory Items & Batches List */}
      <section className="space-y-4" data-testid="hlt-inv-list">
        {items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-600">
            <Package className="mx-auto mb-2 h-7 w-7 text-slate-400" aria-hidden="true" />
            لا توجد أصناف مسجلة في جرد العيادة (HLT-INV) بعد.
          </div>
        ) : (
          items.map((item) => {
            const isLowStock = item.totalQty <= item.minStockThreshold;
            const isRestocking = restockTargetId === item.id;
            return (
              <article
                key={item.id}
                className={`rounded-2xl border bg-white p-5 shadow-xs space-y-4 ${
                  item.hasExpiredBatch ? "border-rose-300" : "border-slate-200"
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-black text-slate-950">{item.itemNameAr}</h3>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                        {item.skuCode}
                      </span>
                      {item.hasExpiredBatch && (
                        <span
                          data-testid={`expired-lock-badge-${item.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-black text-rose-900"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          توجد دفعة منتهية (قفل 409)
                        </span>
                      )}
                      {isLowStock && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                          رصيد منخفض
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      الرصيد الكلي:{" "}
                      <strong className="text-slate-950">
                        {formatHealthNumber(item.totalQty, numeralMode)} {item.unitLabelAr}
                      </strong>{" "}
                      · الحد الأدنى: {formatHealthNumber(item.minStockThreshold, numeralMode)}
                      {item.locationLabel ? ` · الموقع: ${item.locationLabel}` : ""}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setRestockTargetId((prev) => (prev === item.id ? null : item.id))
                    }
                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-black text-emerald-900 hover:bg-emerald-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    توريد دفعة جديدة
                  </button>
                </div>

                {/* Inline Restock Panel */}
                {isRestocking && (
                  <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 sm:grid-cols-4">
                    <label className="text-[11px] font-bold text-slate-700">
                      رقم الدفعة
                      <input
                        type="text"
                        value={restockBatchNo}
                        onChange={(e) => setRestockBatchNo(e.target.value)}
                        className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs"
                      />
                    </label>
                    <label className="text-[11px] font-bold text-slate-700">
                      الكمية
                      <input
                        type="number"
                        min={1}
                        value={restockQty}
                        onChange={(e) => setRestockQty(Math.max(1, Number(e.target.value) || 1))}
                        className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </label>
                    <label className="text-[11px] font-bold text-slate-700">
                      تاريخ الانتهاء
                      <input
                        type="date"
                        value={restockExpiryDate}
                        onChange={(e) => setRestockExpiryDate(e.target.value)}
                        className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </label>
                    <div className="flex items-end gap-2">
                      <button
                        type="button"
                        disabled={busyItemId === item.id}
                        onClick={async () => {
                          await onRestockItem({
                            itemId: item.id,
                            batchNo: restockBatchNo.trim(),
                            qty: restockQty,
                            expiryDate: restockExpiryDate,
                          });
                          setRestockTargetId(null);
                        }}
                        className="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                      >
                        حفظ التوريد
                      </button>
                    </div>
                  </div>
                )}

                {/* Batches Table */}
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[580px] border-collapse text-right text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                        <th className="px-3 py-2 font-black">رقم الدفعة</th>
                        <th className="px-3 py-2 font-black">الكمية المتاحة</th>
                        <th className="px-3 py-2 font-black">تاريخ الانتهاء</th>
                        <th className="px-3 py-2 font-black">حالة الصلاحية</th>
                        <th className="px-3 py-2 font-black">الصرف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {item.batches.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                            لا توجد دفعات نشطة.
                          </td>
                        </tr>
                      ) : (
                        item.batches.map((batch) => {
                          const expired = isHealthBatchExpired(batch.expiryDate);
                          const { status, daysRemaining } = classifyBatchExpiry(batch.expiryDate);
                          const key = `${item.id}:${batch.batchNo}`;
                          const dispenseQty = dispenseQtyMap[key] ?? 1;
                          return (
                            <tr
                              key={key}
                              className={expired ? "bg-rose-50/60" : "hover:bg-slate-50/70"}
                            >
                              <td className="px-3 py-2.5 font-mono font-bold text-slate-900">
                                {batch.batchNo}
                              </td>
                              <td className="px-3 py-2.5 font-bold text-slate-800">
                                {formatHealthNumber(batch.qty, numeralMode)}
                              </td>
                              <td className="px-3 py-2.5 text-slate-700">
                                {formatHealthDateAr(batch.expiryDate, numeralMode)}
                              </td>
                              <td className="px-3 py-2.5">
                                {expired || status === "expired" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-black text-rose-900">
                                    <Ban className="h-3 w-3" aria-hidden="true" />
                                    منتهية — محظور الصرف (409)
                                  </span>
                                ) : status === "expiring_soon" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                                    قريبة الانتهاء ({formatHealthCount(daysRemaining ?? 0, "day", numeralMode)})
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                    صالحة للاستخدام
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                {expired ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      data-testid={`locked-batch-${item.id}-${batch.batchNo}`}
                                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-black text-rose-900"
                                    >
                                      <Lock className="h-3 w-3" aria-hidden="true" />
                                      مقفلة نظاميًا
                                    </span>
                                    {onDisposeExpiredBatch && batch.qty > 0 && (
                                      <button
                                        type="button"
                                        disabled={busyItemId === item.id}
                                        data-testid={`dispose-expired-batch-${item.id}-${batch.batchNo}`}
                                        onClick={() =>
                                          void onDisposeExpiredBatch({
                                            itemId: item.id,
                                            batchNo: batch.batchNo,
                                            qty: batch.qty,
                                            expiryDate: batch.expiryDate,
                                          })
                                        }
                                        className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-rose-700 px-2.5 text-[11px] font-black text-white transition hover:bg-rose-800 disabled:opacity-50"
                                      >
                                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                                        إتلاف دفعة منتهية
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      min={1}
                                      max={Math.max(1, batch.qty)}
                                      aria-label={`كمية الصرف للدفعة ${batch.batchNo}`}
                                      value={dispenseQty}
                                      onChange={(e) =>
                                        setDispenseQtyMap((prev) => ({
                                          ...prev,
                                          [key]: Math.max(1, Number(e.target.value) || 1),
                                        }))
                                      }
                                      className="min-h-8 w-16 rounded-lg border border-slate-300 bg-white px-2 text-xs"
                                    />
                                    <button
                                      type="button"
                                      disabled={busyItemId === item.id || batch.qty <= 0}
                                      onClick={() =>
                                        void onDispenseItem({
                                          itemId: item.id,
                                          batchNo: batch.batchNo,
                                          qty: dispenseQty,
                                          reasonAr: "صرف إسعافي من العيادة المدرسية",
                                        })
                                      }
                                      className="inline-flex min-h-8 items-center rounded-lg bg-[#0D5C46] px-3 text-xs font-bold text-white hover:bg-[#0A4A38] disabled:opacity-50"
                                    >
                                      صرف
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
