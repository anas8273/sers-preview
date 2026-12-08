import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, FileCheck2, FolderKanban, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { computePortfolioReadiness, type PortfolioEntry } from "@shared/portfolio-projection";
import { trpc } from "@/lib/trpc";

type PortfolioReferencePanelProps = {
  workId: number;
  ownerType: string;
  ownerOrganizationId: number | null;
  canWrite?: boolean;
};

const readinessStyle = {
  ready: "border-emerald-200 bg-emerald-50 text-emerald-800",
  needs_attention: "border-amber-200 bg-amber-50 text-amber-900",
  incomplete: "border-slate-200 bg-slate-100 text-slate-700",
} as const;

export default function PortfolioReferencePanel({
  workId,
  ownerType,
  ownerOrganizationId,
  canWrite = true,
}: PortfolioReferencePanelProps) {
  const utils = trpc.useUtils();
  const draftQuery = trpc.domain.portfolioDraft.get.useQuery({ workItemId: workId }, { retry: false });
  const worksQuery = trpc.domain.work.list.useQuery(undefined, { retry: false });
  const assetsQuery = trpc.domain.asset.list.useQuery(undefined, { retry: false });

  const [introduction, setIntroduction] = useState("");
  const [entries, setEntries] = useState<PortfolioEntry[]>([]);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);

  const [newKind, setNewKind] = useState<"work" | "asset">("work");
  const [newRefId, setNewRefId] = useState<number | undefined>();
  const [newSectionTitle, setNewSectionTitle] = useState("الأعمال والتقارير");
  const [versionReason, setVersionReason] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | undefined>();
  const [selectedShareIds, setSelectedShareIds] = useState<string[]>([]);
  const [sharePassword, setSharePassword] = useState("");
  const [createdShareGrant, setCreatedShareGrant] = useState<{
    id: number;
    token: string;
    purpose: string;
    selectedCount: number;
  } | null>(null);
  const [cloneToken, setCloneToken] = useState("");
  const [clonePassword, setClonePassword] = useState("");
  const [clonedWorkId, setClonedWorkId] = useState<number | null>(null);
  const [hydratedWorkId, setHydratedWorkId] = useState<number | null>(null);

  useEffect(() => {
    setDirty(false);
    setStatusMessage(undefined);
    setNewRefId(undefined);
    setVersionReason("");
    setHydratedWorkId(null);
  }, [workId]);

  useEffect(() => {
    if (draftQuery.isLoading) return;
    if (draftQuery.data && !dirty) {
      setIntroduction(draftQuery.data.draft.introduction);
      setEntries(draftQuery.data.draft.entries);
      setRevision(draftQuery.data.draft.revision);
    }
    setHydratedWorkId(workId);
  }, [draftQuery.isLoading, draftQuery.data, draftQuery.isError, dirty, workId]);

  const saveMutation = trpc.domain.portfolioDraft.save.useMutation({
    onSuccess: async result => {
      setRevision(result.draft.revision);
      setDirty(false);
      setStatusMessage("تم حفظ مسودة ملف الإنجاز المرجعي.");
      await utils.domain.portfolioDraft.get.invalidate({ workItemId: workId });
    },
  });

  const createVersionMutation = trpc.domain.portfolioDraft.createVersion.useMutation({
    onSuccess: async result => {
      setVersionReason("");
      setStatusMessage(`تم تثبيت النسخة ${result.versionNumber} من ملف الإنجاز المرجعي.`);
      await Promise.all([
        utils.domain.work.get.invalidate({ id: workId }),
        utils.reviewSupport.versions.invalidate({ workItemId: workId }),
        utils.domain.portfolioDraft.get.invalidate({ workItemId: workId }),
      ]);
    },
  });

  const createShareMutation = trpc.shareGrant.createPortfolioShare.useMutation({
    onSuccess: result => {
      if (!result || !result.token) return;
      setCreatedShareGrant({
        id: result.id,
        token: result.token,
        purpose: result.purpose,
        selectedCount: Array.isArray(result.selectedItemIds) ? result.selectedItemIds.length : 0,
      });
      setSharePassword("");
      setStatusMessage(
        result.purpose === "portfolio_template_clone"
          ? "تم إنشاء منحة قالب نظيف خالٍ من أعمال المستخدم وبياناته."
          : "تم إنشاء منحة قراءة مقيدة للبنود المنتقاة فقط.",
      );
    },
  });

  const cloneTemplateMutation = trpc.shareGrant.clonePortfolioTemplate.useMutation({
    onSuccess: async result => {
      setClonedWorkId(result.workItemId);
      setCloneToken("");
      setClonePassword("");
      setStatusMessage(`تم إنشاء ملف إنجاز نظيف (#${result.workItemId}) من القالب المصرّح.`);
      await utils.domain.work.list.invalidate();
    },
  });

  const sameScopeWorks = useMemo(
    () => (worksQuery.data ?? []).filter(work =>
      work.id !== workId
      && work.type === "report"
      && work.ownerType === ownerType
      && (ownerType === "personal" || work.ownerOrganizationId === ownerOrganizationId)
      && !entries.some(entry => entry.kind === "work" && entry.refId === work.id)),
    [worksQuery.data, workId, ownerType, ownerOrganizationId, entries],
  );

  const sameScopeAssets = useMemo(
    () => (assetsQuery.data ?? []).filter(asset =>
      asset.ownerType === ownerType
      && (ownerType === "personal" || asset.ownerOrganizationId === ownerOrganizationId)
      && !entries.some(entry => entry.kind === "asset" && entry.refId === asset.id)),
    [assetsQuery.data, ownerType, ownerOrganizationId, entries],
  );

  const readiness = useMemo(
    () => computePortfolioReadiness({ introduction, entries }),
    [introduction, entries],
  );

  const titleByRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const resolved of draftQuery.data?.resolvedEntries ?? []) {
      map.set(`${resolved.kind}:${resolved.refId}`, resolved.title);
    }
    for (const work of worksQuery.data ?? []) map.set(`work:${work.id}`, work.title);
    for (const asset of assetsQuery.data ?? []) map.set(`asset:${asset.id}`, asset.title);
    return map;
  }, [draftQuery.data?.resolvedEntries, worksQuery.data, assetsQuery.data]);

  const addEntry = () => {
    if (!newRefId || !newSectionTitle.trim()) return;
    setEntries(current => [
      ...current,
      {
        id: `${newKind}-${newRefId}`,
        sectionTitle: newSectionTitle.trim(),
        kind: newKind,
        refId: newRefId,
      },
    ]);
    setNewRefId(undefined);
    setDirty(true);
    setStatusMessage(undefined);
  };

  const removeEntry = (id: string) => {
    setEntries(current => current.filter(item => item.id !== id));
    setDirty(true);
    setStatusMessage(undefined);
  };

  const handleSave = () => {
    setStatusMessage(undefined);
    saveMutation.mutate({
      workItemId: workId,
      expectedRevision: revision,
      introduction,
      entries,
    });
  };

  const handleCreateVersion = async () => {
    setStatusMessage(undefined);
    let currentRev = revision;
    if (dirty || currentRev === 0) {
      const saved = await saveMutation.mutateAsync({
        workItemId: workId,
        expectedRevision: currentRev,
        introduction,
        entries,
      });
      currentRev = saved.draft.revision;
    }
    await createVersionMutation.mutateAsync({
      workItemId: workId,
      expectedRevision: currentRev,
      reason: versionReason.trim() || undefined,
    });
  };

  return (
    <section
      data-testid="portfolio-reference-panel"
      data-loaded={hydratedWorkId === workId && !draftQuery.isLoading ? "true" : "false"}
      className="min-w-0 rounded-2xl border border-teal-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FolderKanban className="h-5 w-5 shrink-0 text-teal-700" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-teal-700">تجميع مرجعي دون تكرار الملفات</p>
            <h2 className="text-lg font-bold text-slate-950">ملف الإنجاز المرجعي</h2>
          </div>
        </div>
        <span className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold [overflow-wrap:anywhere] ${readinessStyle[readiness.status]}`}>
          {readiness.status === "ready" && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          {readiness.label}
        </span>
      </div>

      {readiness.missingReasons.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pr-5 text-xs text-slate-600">
          {readiness.missingReasons.map(reason => <li key={reason} className="[overflow-wrap:anywhere]">{reason}</li>)}
        </ul>
      )}

      <label className="mt-4 block text-xs font-bold text-slate-700">
        مقدمة ملف الإنجاز
        <textarea
          rows={3}
          maxLength={5000}
          disabled={!canWrite}
          value={introduction}
          onChange={event => { setIntroduction(event.target.value); setDirty(true); }}
          placeholder="ملخص تعريفي لملف الإنجاز والفترة المستهدفة..."
          className="mt-2 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:opacity-60"
        />
      </label>

      {canWrite && (
        <div className="mt-4 min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <p className="text-xs font-bold text-slate-800">إضافة مرجع (عمل أو شاهد من نفس المساحة)</p>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1">
            <select
              aria-label="نوع المرجع"
              value={newKind}
              onChange={event => { setNewKind(event.target.value as "work" | "asset"); setNewRefId(undefined); }}
              className="w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            >
              <option value="work">تقرير محفوظ</option>
              <option value="asset">شاهد من المكتبة</option>
            </select>
            <select
              aria-label="اختيار المرجع"
              value={newRefId ?? ""}
              onChange={event => setNewRefId(Number(event.target.value) || undefined)}
              className="w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            >
              <option value="">{newKind === "work" ? "اختر تقريرًا" : "اختر شاهدًا"}</option>
              {newKind === "work"
                ? sameScopeWorks.map(work => <option key={work.id} value={work.id}>{work.title}</option>)
                : sameScopeAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
            </select>
            <input
              type="text"
              aria-label="عنوان القسم"
              value={newSectionTitle}
              maxLength={128}
              onChange={event => setNewSectionTitle(event.target.value)}
              placeholder="عنوان القسم"
              className="w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={addEntry}
            disabled={!newRefId || !newSectionTitle.trim()}
            className="mt-2.5 inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-xl border border-teal-300 bg-white px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> إضافة إلى ملف الإنجاز
          </button>
        </div>
      )}

      {entries.length > 0 && (
        <ul className="mt-4 space-y-2">
          {entries.map(entry => (
            <li key={entry.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {canWrite && (
                  <input
                    type="checkbox"
                    aria-label={`تحديد للمشاركة ${titleByRef.get(`${entry.kind}:${entry.refId}`) ?? entry.refId}`}
                    checked={selectedShareIds.includes(entry.id)}
                    onChange={event =>
                      setSelectedShareIds(prev =>
                        event.target.checked
                          ? [...prev, entry.id]
                          : prev.filter(item => item !== entry.id),
                      )
                    }
                    className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-slate-900">
                    {titleByRef.get(`${entry.kind}:${entry.refId}`) ?? `#${entry.refId}`}
                  </span>
                  <span className="block text-[11px] text-slate-600 [overflow-wrap:anywhere]">
                    {entry.sectionTitle} · {entry.kind === "work" ? "تقرير مرجعي" : "شاهد مرجعي"}
                  </span>
                </div>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => removeEntry(entry.id)}
                  aria-label={`إزالة ${titleByRef.get(`${entry.kind}:${entry.refId}`) ?? entry.refId}`}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-red-50 hover:text-red-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canWrite && (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={!dirty || saveMutation.isPending}
              className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saveMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              حفظ المسودة المرجعية
            </button>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-4">
            <input
              type="text"
              value={versionReason}
              onChange={event => setVersionReason(event.target.value)}
              maxLength={255}
              placeholder="سبب تثبيت النسخة (اختياري)"
              className="w-full min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => void handleCreateVersion().catch(() => undefined)}
              disabled={entries.length === 0 || saveMutation.isPending || createVersionMutation.isPending}
              className="mt-2.5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {createVersionMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
              تثبيت نسخة ملف الإنجاز
            </button>
          </div>

          <div className="mt-4 min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <p className="text-xs font-bold text-slate-800">المشاركة المقيدة والقوالب النظيفة (ShareGrant)</p>
            <input
              type="password"
              value={sharePassword}
              onChange={event => setSharePassword(event.target.value)}
              placeholder="كلمة مرور اختيارية (6 أحرف فأكثر)"
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
            {sharePassword.trim().length > 0 && sharePassword.trim().length < 6 && (
              <p role="alert" className="text-[11px] font-bold text-amber-800 [overflow-wrap:anywhere]">
                كلمة المرور قصيرة: أدخل 6 أحرف فأكثر لحماية المشاركة، أو اترك الحقل فارغًا للمشاركة بدون كلمة مرور.
              </p>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <button
                type="button"
                disabled={
                  selectedShareIds.length === 0 ||
                  createShareMutation.isPending ||
                  (sharePassword.trim().length > 0 && sharePassword.trim().length < 6)
                }
                onClick={() =>
                  void createShareMutation
                    .mutateAsync({
                      workItemId: workId,
                      purpose: "portfolio_item_read",
                      selectedItemIds: selectedShareIds,
                      password: sharePassword.trim().length >= 6 ? sharePassword.trim() : undefined,
                    })
                    .catch(() => undefined)
                }
                className="inline-flex min-h-10 w-full min-w-0 items-center justify-center rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-50 disabled:opacity-50"
              >
                مشاركة البنود المحددة فقط ({selectedShareIds.length})
              </button>
              <button
                type="button"
                disabled={
                  createShareMutation.isPending ||
                  (sharePassword.trim().length > 0 && sharePassword.trim().length < 6)
                }
                onClick={() =>
                  void createShareMutation
                    .mutateAsync({
                      workItemId: workId,
                      purpose: "portfolio_template_clone",
                      password: sharePassword.trim().length >= 6 ? sharePassword.trim() : undefined,
                    })
                    .catch(() => undefined)
                }
                className="inline-flex min-h-10 w-full min-w-0 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                إنشاء رابط قالب نظيف (بدون أعمال)
              </button>
            </div>
            {createdShareGrant && (
              <div className="min-w-0 rounded-lg border border-teal-200 bg-white p-2.5 text-[11px] text-slate-800 space-y-1">
                <p className="font-bold text-teal-900 [overflow-wrap:anywhere]">
                  رمز المنحة ({createdShareGrant.purpose === "portfolio_template_clone" ? "قالب نظيف" : `${createdShareGrant.selectedCount} بنود منتقاة`}):
                </p>
                <code className="block break-all font-mono text-[11px] text-slate-700" dir="ltr">
                  {createdShareGrant.token}
                </code>
                {createdShareGrant.purpose === "portfolio_item_read" && (
                  <a
                    href={`/output/${createdShareGrant.token}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block max-w-full font-bold text-teal-700 underline [overflow-wrap:anywhere]"
                  >
                    فتح رابط القراءة المقيد
                  </a>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-200/80">
              <input
                type="text"
                value={cloneToken}
                onChange={event => setCloneToken(event.target.value)}
                placeholder="أدخل رمز قالب مصرّح للاستنساخ النظيف"
                className="w-full min-w-0 max-w-full sm:flex-1 sm:min-w-[180px] lg:w-full lg:flex-none lg:min-w-0 xl:flex-1 xl:min-w-[180px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              />
              <input
                type="password"
                value={clonePassword}
                onChange={event => setClonePassword(event.target.value)}
                placeholder="كلمة مرور القالب (اختياري)"
                className="w-full min-w-0 max-w-full sm:w-auto sm:min-w-[150px] lg:w-full lg:min-w-0 xl:w-auto xl:min-w-[150px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={cloneToken.trim().length < 16 || cloneTemplateMutation.isPending}
                onClick={() =>
                  void cloneTemplateMutation
                    .mutateAsync({
                      token: cloneToken.trim(),
                      ...(clonePassword.trim() ? { password: clonePassword.trim() } : {}),
                    })
                    .catch(() => undefined)
                }
                className="inline-flex min-h-10 w-full max-w-full sm:w-auto lg:w-full xl:w-auto items-center justify-center rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                استنساخ قالب نظيف
              </button>
            </div>
            {clonedWorkId && (
              <p className="text-[11px] font-bold text-emerald-800 [overflow-wrap:anywhere]">
                تم إنشاء ملف الإنجاز النظيف رقم #{clonedWorkId} في مساحة أعمالك دون أي أعمال أو أصول من المستخدم السابق.
              </p>
            )}
          </div>
        </>
      )}

      {statusMessage && <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 [overflow-wrap:anywhere]">{statusMessage}</p>}
      {(saveMutation.error || createVersionMutation.error || createShareMutation.error || cloneTemplateMutation.error) && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700 [overflow-wrap:anywhere]">
          {saveMutation.error?.message || createVersionMutation.error?.message || createShareMutation.error?.message || cloneTemplateMutation.error?.message}
        </p>
      )}
    </section>
  );
}
