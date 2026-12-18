"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/** Accessible modal dialog: focus moves in on open, Escape closes, focus returns on close. */
export function Dialog({
  title,
  subtitle,
  tone = "default",
  children,
  onClose,
  footer,
  width = "max-w-md",
}: {
  title: string;
  subtitle?: string;
  tone?: "default" | "buy" | "alert";
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  width?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("input, textarea, select, button:not([data-close])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href]")].filter((el) => !el.hasAttribute("disabled"));
        if (!items.length) return;
        const firstEl = items[0]!;
        const lastEl = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  const headerStyle =
    tone === "buy"
      ? { background: "radial-gradient(circle at top right, #064E3B 0%, #0A1128 72%)" }
      : tone === "alert"
        ? { background: "radial-gradient(circle at top right, #7F1D1D 0%, #0A1128 72%)" }
        : { background: "linear-gradient(135deg, #0A1128 0%, #162040 100%)" };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[#0A1128]/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className={`w-full ${width} overflow-hidden rounded-t-[20px] border border-line bg-panel shadow-[var(--shadow)] sm:rounded-[20px]`}>
        <div className="flex items-center justify-between border-b border-white/12 px-5 py-3.5 text-white" style={headerStyle}>
          <div>
            <h2 id={id} className="text-[15px] font-semibold text-white">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-xs text-white/75">{subtitle}</p>}
          </div>
          <button data-close className="rounded-full p-1.5 text-white/75 hover:bg-white/10 hover:text-white" aria-label="Close dialog" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-panel-2/60 px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}
