import type { ReactNode } from "react";

export function Empty({ title, body, action, icon = "◌" }: { title: string; body?: string; action?: ReactNode; icon?: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div aria-hidden className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-panel-2 text-xl text-faint">
        {icon}
      </div>
      <p className="text-[14px] font-semibold">{title}</p>
      {body && <p className="mt-1 max-w-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-muted" role="status">
      <span aria-hidden className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-buy" />
      {label}…
    </div>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel shadow-[var(--shadow-card)] ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5 sm:py-3.5">
          {title && <h2 className="text-[15px] font-semibold tracking-tight text-text">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="scroll-thin flex flex-nowrap gap-2 overflow-x-auto border-b border-line px-3 py-2.5 sm:px-4 sm:py-3">
      {items.map((it) => {
        const active = value === it.value;
        return (
          <button
            key={it.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition sm:px-4 sm:text-[13px] ${
              active ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
            }`}
          >
            {it.label}
            {it.count !== undefined && (
              <span className={`num rounded-full px-1.5 py-px text-[11px] font-semibold ${active ? "bg-white/15 text-white" : "bg-panel text-muted"}`}>{it.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Dark-to-light split-canvas hero band sitting above overlapping bento cards. */
export function SplitCanvasHeader({
  title,
  subtitle,
  right,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="overflow-hidden bg-navy px-3 pt-3 pb-10 text-white sm:px-4 lg:px-6">
      <div className="mx-auto flex max-w-[1200px] min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[18px] font-bold tracking-tight text-white">{title}</h1>
          {subtitle && <p className="mt-0.5 text-xs text-white/65">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children && <div className="mx-auto mt-3 max-w-[1200px]">{children}</div>}
    </div>
  );
}
