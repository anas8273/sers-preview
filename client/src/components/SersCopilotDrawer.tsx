import React, { useState } from "react";
import { useLocation } from "wouter";
import { Sparkles, X, Send, Loader2, ArrowUpLeft } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUserStore } from "@/stores/userStore";
import { Button } from "@/components/ui/button";

export default function SersCopilotDrawer() {
  const [location, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const roleTitle = useUserStore(s => s.profile.jobTitle || "معلم");
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<{ answer?: string; actionSteps?: string[]; suggestedRoutes?: Array<{ label: string; path: string }> } | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const copilotMut = trpc.studio.copilotAssist.useMutation();

  if (!isAuthenticated || location.startsWith("/output/") || location === "/login" || location === "/register") {
    return null;
  }

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setErrorMsg("");
    try {
      const res = await copilotMut.mutateAsync({
        roleTitle,
        currentPath: location,
        question: question.trim(),
      });
      setReply(res.reply as any);
    } catch (err: any) {
      setErrorMsg(err?.message || "المساعد الذكي غير متاح حالياً");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="افتح مساعد سيرس الذكي"
        className="fixed bottom-20 left-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-teal-700 px-4 text-xs font-bold text-white shadow-lg transition hover:bg-teal-800 sm:bottom-6"
      >
        <Sparkles className="h-4 w-4" />
        <span>مساعد سيرس</span>
      </button>

      {open && (
        <aside dir="rtl" className="fixed inset-y-0 left-0 z-50 flex w-full max-w-md flex-col border-r border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-200 bg-teal-700 px-4 py-3.5 text-white">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5" />
              <div>
                <h2 className="text-sm font-black">مساعد سيرس السياقي (SERS Copilot)</h2>
                <p className="text-[11px] text-teal-100">الدور: {roleTitle} • المسار: {location}</p>
              </div>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق" className="rounded-lg p-1 hover:bg-white/15">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              اسألني عن شواهد الأداء الوظيفي، تحضير الدروس، تقويم ETEC، أو اطلب توجيهك للأداة الأنسب داخل المنصة.
            </div>

            {errorMsg && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {errorMsg}
              </div>
            )}

            {reply && (
              <div className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/40 p-4 text-sm">
                <p className="leading-7 text-slate-900">{reply.answer}</p>
                {Array.isArray(reply.actionSteps) && reply.actionSteps.length > 0 && (
                  <ul className="list-disc space-y-1 pr-5 text-xs text-slate-700">
                    {reply.actionSteps.map((st, idx) => <li key={idx}>{st}</li>)}
                  </ul>
                )}
                {Array.isArray(reply.suggestedRoutes) && reply.suggestedRoutes.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {reply.suggestedRoutes.map((r, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => { setOpen(false); navigate(r.path); }}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        <span>{r.label}</span>
                        <ArrowUpLeft className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <form onSubmit={ask} className="border-t border-slate-200 p-3">
            <div className="flex gap-2">
              <input
                value={question}
                onChange={e => setQuestion(e.target.value)}
                placeholder="اكتب سؤالك هنا..."
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
              <Button type="submit" disabled={copilotMut.isPending || !question.trim()}>
                {copilotMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          </form>
        </aside>
      )}
    </>
  );
}
