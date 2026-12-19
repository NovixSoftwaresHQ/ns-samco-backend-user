"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type Tone = "success" | "error" | "info";
interface Toast {
  id: number;
  tone: Tone;
  title: string;
  body?: string;
}

const ToastContext = createContext<((t: Omit<Toast, "id">) => void) | null>(null);

export function useToast() {
  const v = useContext(ToastContext);
  if (!v) throw new Error("useToast outside ToastProvider");
  return v;
}

const TONE: Record<Tone, string> = {
  success: "border-l-up",
  error: "border-l-down",
  info: "border-l-buy",
};
const ICON: Record<Tone, string> = { success: "✓", error: "!", info: "i" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = next.current++;
    setToasts((list) => [...list.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), t.tone === "error" ? 7000 : 4500);
  }, []);

  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-3 bottom-16 z-[100] flex w-[min(360px,calc(100vw-1.5rem))] flex-col gap-2 lg:right-4 lg:bottom-4" aria-live="polite" role="status">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto rounded-2xl border border-line border-l-4 bg-panel px-4 py-3 shadow-[var(--shadow)] ${TONE[t.tone]}`}>
            <div className="flex items-start gap-2">
              <span aria-hidden className="mt-px font-bold text-muted">
                {ICON[t.tone]}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t.title}</p>
                {t.body && <p className="mt-0.5 break-words text-muted">{t.body}</p>}
              </div>
              <button className="text-faint hover:text-text" aria-label="Dismiss notification" onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))}>
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
