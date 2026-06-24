"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

type ToastTone = "success" | "error" | "info";
type Toast = {
  id: string;
  tone: ToastTone;
  title: string;
  detail?: string;
};

type FeedbackContextValue = {
  notify: (toast: Omit<Toast, "id">) => void;
};

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((toast: Omit<Toast, "id">) => {
    const id = crypto.randomUUID();
    setToasts((current) => [{ ...toast, id }, ...current].slice(0, 5));
    window.setTimeout(() => dismiss(id), toast.tone === "error" ? 6500 : 4200);
  }, [dismiss]);

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="fixed right-4 top-20 z-[1000] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-3">
        {toasts.map((toast) => {
          const Icon = toast.tone === "success" ? CheckCircle2 : toast.tone === "error" ? AlertTriangle : Info;
          const toneClass = toast.tone === "success"
            ? "border-emerald-400/70 bg-emerald-950/95 text-emerald-100"
            : toast.tone === "error"
              ? "border-red-400/70 bg-red-950/95 text-red-100"
              : "border-amber-400/70 bg-zinc-950/95 text-amber-100";
          return (
            <article key={toast.id} className={`rounded-md border p-3 shadow-[0_0_30px_rgba(0,0,0,0.45)] backdrop-blur ${toneClass}`}>
              <div className="flex items-start gap-3">
                <Icon size={18} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black uppercase tracking-wide">{toast.title}</p>
                  {toast.detail ? <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 opacity-90">{toast.detail}</p> : null}
                </div>
                <button type="button" onClick={() => dismiss(toast.id)} className="rounded border border-white/10 p-1 opacity-70 transition hover:opacity-100" aria-label="Dismiss notification">
                  <X size={14} />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) {
    return {
      notify: () => undefined
    };
  }
  return context;
}
