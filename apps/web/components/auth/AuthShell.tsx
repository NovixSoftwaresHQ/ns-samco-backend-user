import type { ReactNode } from "react";
import { LogoMark } from "../ui/Logo";

/** Split-screen auth layout: brand panel + form. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg lg:flex-row">
      <aside className="relative hidden overflow-hidden bg-[#0b1f45] text-white lg:flex lg:w-[46%] lg:flex-col lg:justify-between lg:p-12">
        <div aria-hidden className="absolute -top-32 -right-24 h-96 w-96 rounded-full bg-[#b7862c]/20 blur-3xl" />
        <div aria-hidden className="absolute -bottom-40 -left-20 h-96 w-96 rounded-full bg-[#1d4ed8]/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <LogoMark size={40} />
          <div>
            <p className="text-xl font-bold tracking-tight">Aurum</p>
            <p className="text-[11px] font-semibold tracking-[0.18em] text-[#e7c172] uppercase">Paper Trading</p>
          </div>
        </div>
        <div className="relative max-w-md">
          <h1 className="text-3xl leading-tight font-semibold">Practise trading gold, currencies and stocks — without risking a rupee.</h1>
          <ul className="mt-8 space-y-3 text-[14px] text-white/85">
            {[
              "₹10,00,000 in virtual funds to start, reset any time",
              "Market, limit and stop-loss orders · intraday, delivery and carry forward",
              "Live-updating simulated prices, charts, watchlists, positions and P&L",
              "Price alerts and order notifications",
            ].map((f) => (
              <li key={f} className="flex gap-3">
                <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#e7c172]" />
                {f}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/60">
          Paper trading only. Prices are simulated and are not live exchange quotes. No real orders, deposits or withdrawals.
        </p>
      </aside>
      <main id="main" className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <LogoMark size={34} />
            <div>
              <p className="text-lg font-bold text-brand">Aurum</p>
              <p className="text-[10px] font-semibold tracking-[0.18em] text-gold uppercase">Paper Trading</p>
            </div>
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
          <p className="mt-1 text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
          <p className="mt-8 rounded-md bg-panel-2 px-3 py-2 text-xs text-muted lg:hidden">Paper trading · virtual funds.</p>
        </div>
      </main>
    </div>
  );
}

export function Field({ label, error, children, hint }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-faint">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-down">{error}</span>}
    </label>
  );
}

export const inputClass =
  "w-full rounded-md border border-line bg-panel px-3 py-2.5 text-[14px] outline-none transition focus:border-buy focus:ring-2 focus:ring-buy/20";
