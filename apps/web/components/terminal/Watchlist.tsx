"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { fmt } from "@/lib/format";
import { quotesStore, useQuote, useQuotesVersion } from "@/lib/quotes-store";
import type { Instrument, Watchlist as WatchlistT } from "@/lib/types";
import { useAccount } from "../providers/AccountProvider";
import { useLive } from "../providers/LiveProvider";
import { useToast } from "../providers/ToastProvider";
import { Change } from "../ui/Change";
import { IconBell, IconBriefcase, IconChart, IconDepth, IconPencil, IconPlus, IconSearch, IconTrash } from "../ui/Icons";
import { Sparkline } from "../ui/Sparkline";
import { AlertDialog } from "./AlertDialog";
import { MarketDepth } from "./MarketDepth";
import { useOrderWindow } from "./OrderWindow";

const SLOT_KEY = "aurum.watchlist.slot";

function MobileIndexChip({ symbol, label }: { symbol: string; label: string }) {
  const live = useLive();
  const inst = live.bySymbol.get(symbol);
  const q = useQuote(inst?.id);
  if (!inst) return null;
  const dir = Number(q?.change ?? 0);
  return (
    <Link href={`/chart/${encodeURIComponent(symbol)}`} className="flex shrink-0 items-center gap-1.5 rounded-full bg-panel-2 px-2.5 py-1 text-[11px]">
      <span className="font-semibold text-text">{label}</span>
      <Change value={q?.change} pct={q?.changePct} decimals={2} className="font-medium" />
      <Sparkline points={quotesStore.history(inst.id)} direction={dir > 0 ? "up" : dir < 0 ? "down" : "flat"} width={26} height={12} filled={false} />
    </Link>
  );
}

export function Watchlist({ className = "" }: { className?: string }) {
  const account = useAccount();
  const live = useLive();
  const toast = useToast();
  const [slot, setSlot] = useState(1);
  const [tab, setTab] = useState<"list" | "gainers" | "losers">("list");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [alertFor, setAlertFor] = useState<Instrument | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [showRupeeDelta, setShowRupeeDelta] = useState(true);

  useEffect(() => {
    const saved = Number(localStorage.getItem(SLOT_KEY));
    if (saved >= 1 && saved <= 5) setSlot(saved);
  }, []);
  useEffect(() => {
    localStorage.setItem(SLOT_KEY, String(slot));
  }, [slot]);

  const current = account.watchlists.find((w) => w.slot === slot);
  const items = (current?.items ?? []).map((it) => live.byId.get(it.instrumentId)).filter((i): i is Instrument => Boolean(i));

  const heldQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of account.holdings) {
      if (h.quantity > 0) map.set(h.instrumentId, (map.get(h.instrumentId) ?? 0) + h.quantity);
    }
    for (const p of account.positions) {
      if (p.netQuantity !== 0) map.set(p.instrumentId, (map.get(p.instrumentId) ?? 0) + Math.abs(p.netQuantity));
    }
    return map;
  }, [account.holdings, account.positions]);

  useQuotesVersion();
  const moverItems = useMemo(() => {
    if (tab === "list") return [];
    const sorted = live.instruments
      .filter((i) => i.tradable)
      .map((i) => ({ inst: i, q: quotesStore.get(i.id) }))
      .filter((r) => r.q)
      .sort((a, b) => Number(b.q!.changePct) - Number(a.q!.changePct));
    return (tab === "gainers" ? sorted.slice(0, 12) : sorted.slice(-12).reverse()).map((r) => r.inst);
  }, [tab, live.instruments]);

  const visibleItems = tab === "list" ? items : moverItems;

  async function mutate(path: string, method: "POST" | "DELETE" | "PATCH", body?: unknown) {
    try {
      const r = await api<{ items: WatchlistT[] }>(path, { method, body: body ?? {} });
      account.setWatchlists(r.items);
    } catch (err) {
      toast({ tone: "error", title: "Watchlist not updated", body: errorMessage(err) });
    }
  }

  return (
    <aside className={`flex min-h-0 flex-col overflow-hidden bg-panel ${className}`} aria-label="Watchlist">
      {/* Compact live index strip on mobile matching Screenshot 2 */}
      <div className="scroll-thin flex items-center gap-2 overflow-x-auto border-b border-line px-3 py-2 md:hidden">
        <MobileIndexChip symbol="NIFTY 50" label="Nifty 50" />
        <MobileIndexChip symbol="SENSEX" label="Sensex" />
        <MobileIndexChip symbol="NIFTY BANK" label="Bank Nifty" />
      </div>

      {/* Top Tabs matching PikSpec mobile Watchlist ("Your Watchlist" underlined in #1A63FD) */}
      <div className="border-b border-line px-3.5 pt-2.5 pb-2.5">
        <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-line">
          <div className="flex items-center gap-4">
            {(
              [
                ["list", "Your Watchlist"],
                ["gainers", "Gainers"],
                ["losers", "Losers"],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`relative pb-2 text-[13px] font-semibold transition ${
                    active ? "text-brand-2 after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:rounded-full after:bg-brand-2" : "text-muted hover:text-text"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => document.getElementById("instrument-search")?.focus()}
            aria-label="Focus watchlist search"
            className="pb-2 text-brand-2 transition hover:opacity-80"
          >
            <IconSearch className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar row matching PikSpec sky-blue bordered utility pills */}
        {tab === "list" && (
          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => document.getElementById("instrument-search")?.focus()}
              aria-label="Add instrument to watchlist"
              title="Search and add symbol"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-sky-border bg-sky-soft text-brand-2 transition hover:brightness-95"
            >
              <IconPlus className="h-3.5 w-3.5" />
            </button>

            {renaming && current ? (
              <form
                className="flex min-w-0 flex-1 items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = new FormData(e.currentTarget).get("name")?.toString().trim();
                  if (name) void mutate(`/watchlists/${slot}`, "PATCH", { name });
                  setRenaming(false);
                }}
              >
                <input
                  name="name"
                  defaultValue={current.name}
                  maxLength={24}
                  autoFocus
                  aria-label="Watchlist name"
                  className="w-full rounded-full border border-buy bg-panel-2 px-2.5 py-1 text-xs text-text outline-none"
                  onBlur={() => setRenaming(false)}
                />
              </form>
            ) : (
              <button
                className="inline-flex min-w-0 items-center gap-1 rounded-full bg-pill-idle px-3 py-1 text-[11px] font-semibold text-text-body transition hover:text-text"
                onClick={() => setRenaming(true)}
                title="Rename watchlist"
              >
                <span className="max-w-[116px] truncate">{current?.name ?? `List ${slot}`}</span>
                <IconPencil className="h-2.5 w-2.5 shrink-0 opacity-70" />
              </button>
            )}

            <nav className="ml-auto flex items-center gap-0.5 rounded-full bg-panel-2 p-0.5" aria-label="Watchlists">
              {[1, 2, 3, 4, 5].map((n) => {
                const active = slot === n;
                return (
                  <button
                    key={n}
                    onClick={() => setSlot(n)}
                    aria-current={active ? "true" : undefined}
                    title={account.watchlists.find((w) => w.slot === n)?.name}
                    className={`num h-6 min-w-6 rounded-full px-1.5 text-[11px] font-semibold transition ${
                      active ? "bg-cta-buy text-white shadow-xs" : "text-muted hover:text-text"
                    }`}
                  >
                    {n}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => setShowRupeeDelta((v) => !v)}
              title={showRupeeDelta ? "Showing ₹ & % change" : "Showing % change"}
              aria-label="Toggle rupee change display"
              className="flex h-7 items-center justify-center rounded-full border border-sky-border bg-sky-soft px-2.5 text-[11px] font-bold text-brand-2 transition hover:brightness-95"
            >
              {showRupeeDelta ? "₹" : "%"}
            </button>
          </div>
        )}

        <InstrumentSearch
          inList={new Set(items.map((i) => i.id))}
          onAdd={(inst) => {
            setTab("list");
            void mutate(`/watchlists/${slot}/items`, "POST", { instrumentId: inst.id });
          }}
        />
      </div>

      {/* Watchlist rows matching PikSpec & DABUR hover pop-out */}
      <ul className="scroll-thin min-h-0 flex-1 divide-y divide-line overflow-y-auto px-2 py-1" role="list">
        {!account.loaded && <li className="px-3 py-6 text-center text-muted">Loading watchlist…</li>}
        {account.loaded && visibleItems.length === 0 && (
          <li className="px-5 py-10 text-center text-muted">
            <p className="text-[14px] font-semibold text-text">{tab === "list" ? "This watchlist is empty" : "No instruments"}</p>
            {tab === "list" && <p className="mt-1 text-xs">Search above to add gold, currencies, indices or stocks.</p>}
          </li>
        )}
        {visibleItems.map((inst) => (
          <li key={inst.id} className="border-line">
            <WatchlistRow
              instrument={inst}
              heldQty={heldQtyMap.get(inst.id) ?? 0}
              showRupeeDelta={showRupeeDelta}
              inList={items.some((x) => x.id === inst.id)}
              expanded={expanded === inst.id}
              onToggleDepth={() => setExpanded((e) => (e === inst.id ? null : inst.id))}
              onRemove={() => mutate(`/watchlists/${slot}/items/${inst.id}`, "DELETE")}
              onAdd={() => mutate(`/watchlists/${slot}/items`, "POST", { instrumentId: inst.id })}
              onAlert={() => setAlertFor(inst)}
            />
            {expanded === inst.id && (
              <ExpandedRowPanel
                instrument={inst}
                inList={items.some((x) => x.id === inst.id)}
                onAlert={() => setAlertFor(inst)}
                onRemove={() => mutate(`/watchlists/${slot}/items/${inst.id}`, "DELETE")}
                onAdd={() => mutate(`/watchlists/${slot}/items`, "POST", { instrumentId: inst.id })}
              />
            )}
          </li>
        ))}
      </ul>

      {alertFor && <AlertDialog instrument={alertFor} onClose={() => setAlertFor(null)} />}
    </aside>
  );
}

function ExpandedRowPanel({
  instrument,
  inList,
  onAlert,
  onRemove,
  onAdd,
}: {
  instrument: Instrument;
  inList: boolean;
  onAlert: () => void;
  onRemove: () => void;
  onAdd: () => void;
}) {
  const openOrder = useOrderWindow();
  const router = useRouter();
  return (
    <div className="mb-2 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 px-1 pt-1">
        {instrument.tradable && (
          <>
            <button
              className="rounded-full bg-cta-buy px-3.5 py-1 text-xs font-semibold text-white"
              onClick={() => openOrder({ instrumentId: instrument.id, side: "BUY" })}
            >
              Buy
            </button>
            <button
              className="rounded-full bg-sell px-3.5 py-1 text-xs font-semibold text-white"
              onClick={() => openOrder({ instrumentId: instrument.id, side: "SELL" })}
            >
              Sell
            </button>
          </>
        )}
        <button
          className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text hover:text-text"
          onClick={() => router.push(`/chart/${encodeURIComponent(instrument.symbol)}`)}
        >
          Chart
        </button>
        <button
          className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text hover:text-text"
          onClick={onAlert}
        >
          Alert
        </button>
        <button
          className="ml-auto rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text hover:text-text"
          onClick={inList ? onRemove : onAdd}
        >
          {inList ? "Remove" : "+ Add"}
        </button>
      </div>
      <MarketDepth instrument={instrument} />
    </div>
  );
}

const WatchlistRow = memo(function WatchlistRow({
  instrument,
  heldQty,
  showRupeeDelta,
  inList,
  expanded,
  onToggleDepth,
  onRemove,
  onAdd,
  onAlert,
}: {
  instrument: Instrument;
  heldQty: number;
  showRupeeDelta: boolean;
  inList: boolean;
  expanded: boolean;
  onToggleDepth: () => void;
  onRemove: () => void;
  onAdd: () => void;
  onAlert: () => void;
}) {
  const quote = useQuote(instrument.id);
  const openOrder = useOrderWindow();
  const router = useRouter();
  const [flash, setFlash] = useState<"" | "flash-up" | "flash-down">("");
  const lastSeq = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!quote) return;
    if (lastSeq.current && lastSeq.current !== quote.sequence) {
      const prev = quotesStore.previousLtp(instrument.id);
      if (prev && prev !== quote.ltp) {
        setFlash(Number(quote.ltp) > Number(prev) ? "flash-up" : "flash-down");
        const t = setTimeout(() => setFlash(""), 800);
        lastSeq.current = quote.sequence;
        return () => clearTimeout(t);
      }
    }
    lastSeq.current = quote.sequence;
  }, [quote, instrument.id]);

  const dir = Number(quote?.change ?? 0);
  const sparkDir = dir > 0 ? "up" : dir < 0 ? "down" : "flat";
  const sparkPoints = quotesStore.history(instrument.id);
  const tradable = instrument.tradable;

  return (
    <div
      className={`group relative flex cursor-pointer items-center justify-between gap-2 px-2.5 py-3 transition duration-150 outline-none lg:hover:z-20 lg:hover:-mx-1 lg:hover:rounded-xl lg:hover:bg-panel lg:hover:px-3.5 lg:hover:shadow-[var(--shadow-row)] lg:focus-visible:z-20 lg:focus-visible:rounded-xl lg:focus-visible:bg-panel lg:focus-visible:shadow-[var(--shadow-row)] ${
        expanded ? "z-10 rounded-xl bg-panel shadow-[var(--shadow-row)]" : ""
      } ${flash}`}
      tabIndex={0}
      role="button"
      aria-expanded={expanded}
      aria-label={`${instrument.symbol}, last price ${fmt(quote?.ltp, instrument.displayDecimals)}, change ${quote?.changePct ?? 0} percent. Press B to buy, S to sell, Enter for market depth.`}
      onClick={onToggleDepth}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggleDepth();
        } else if (tradable && (e.key === "b" || e.key === "B")) openOrder({ instrumentId: instrument.id, side: "BUY" });
        else if (tradable && (e.key === "s" || e.key === "S")) openOrder({ instrumentId: instrument.id, side: "SELL" });
      }}
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-bold tracking-tight text-text">{instrument.symbol}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
          <span>{instrument.exchange}</span>
          {heldQty > 0 && (
            <span className="num inline-flex items-center gap-0.5 text-[10px] font-medium text-muted" title="Held / open quantity">
              <span>•</span>
              <IconBriefcase className="h-2.5 w-2.5" />
              {heldQty}
            </span>
          )}
          {instrument.segment === "INDEX" && <span className="rounded bg-panel-2 px-1 text-[9px]">INDEX</span>}
          {instrument.halted && <span className="rounded bg-sell-soft px-1 text-[9px] font-semibold text-sell">HALTED</span>}
        </div>
      </div>

      <Sparkline points={sparkPoints} direction={sparkDir} width={58} height={22} filled={false} />

      <div className="min-w-[96px] shrink-0 text-right">
        <div className="num text-[13px] font-bold text-text-strong">{fmt(quote?.ltp, instrument.displayDecimals)}</div>
        <Change
          value={showRupeeDelta ? quote?.change : undefined}
          pct={quote?.changePct}
          decimals={instrument.displayDecimals}
          className="text-[11px] font-medium"
        />
      </div>

      {/* Desktop hover / focus actions */}
      <div
        className="absolute inset-y-0 right-2 hidden items-center gap-1 rounded-r-xl bg-panel/95 pl-2 backdrop-blur-xs lg:group-hover:flex lg:group-focus-within:flex"
        onClick={(e) => e.stopPropagation()}
      >
        {tradable && (
          <>
            <button
              className="rounded-full bg-cta-buy px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
              onClick={() => openOrder({ instrumentId: instrument.id, side: "BUY" })}
              aria-label={`Buy ${instrument.symbol}`}
            >
              B
            </button>
            <button
              className="rounded-full bg-sell px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
              onClick={() => openOrder({ instrumentId: instrument.id, side: "SELL" })}
              aria-label={`Sell ${instrument.symbol}`}
            >
              S
            </button>
          </>
        )}
        <RowIcon label="Market depth" onClick={onToggleDepth}>
          <IconDepth />
        </RowIcon>
        <RowIcon label="Chart" onClick={() => router.push(`/chart/${encodeURIComponent(instrument.symbol)}`)}>
          <IconChart />
        </RowIcon>
        <RowIcon label="Price alert" onClick={onAlert}>
          <IconBell />
        </RowIcon>
        {inList ? (
          <RowIcon label="Remove from watchlist" onClick={onRemove}>
            <IconTrash />
          </RowIcon>
        ) : (
          <RowIcon label="Add to watchlist" onClick={onAdd}>
            <IconPlus />
          </RowIcon>
        )}
      </div>
    </div>
  );
});

function RowIcon({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={label} aria-label={label} onClick={onClick} className="rounded-full border border-line bg-panel-2 p-1.5 text-muted transition hover:border-line-strong hover:text-text">
      {children}
    </button>
  );
}

function InstrumentSearch({ inList, onAdd }: { inList: Set<string>; onAdd: (i: Instrument) => void }) {
  const live = useLive();
  const openOrder = useOrderWindow();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const term = q.trim().toUpperCase();
    if (!term) return [];
    return live.instruments
      .filter((i) => i.symbol.toUpperCase().includes(term) || i.name.toUpperCase().includes(term) || i.segment.includes(term) || i.exchange.includes(term))
      .slice(0, 12);
  }, [q, live.instruments]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  return (
    <div ref={boxRef} className="relative">
      <label className="flex items-center gap-2 rounded-full border border-line bg-bg px-3 py-1.5 transition focus-within:border-buy focus-within:bg-panel">
        <IconSearch className="h-3.5 w-3.5 text-muted" />
        <span className="sr-only">Search instruments</span>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && results[active]) {
              onAdd(results[active]);
              setQ("");
            } else if (e.key === "Escape") setOpen(false);
          }}
          id="instrument-search"
          placeholder="Search symbol or add"
          className="w-full bg-transparent text-xs text-text outline-none placeholder:text-muted"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="instrument-search-results"
          aria-autocomplete="list"
        />
        <kbd className="hidden rounded-full border border-line bg-panel px-1.5 py-0.5 text-[10px] font-medium text-muted sm:inline">/</kbd>
      </label>
      {open && results.length > 0 && (
        <ul id="instrument-search-results" role="listbox" className="scroll-thin absolute inset-x-0 top-full z-30 mt-1.5 max-h-80 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-1 shadow-[var(--shadow)]">
          {results.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === active} className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${i === active ? "bg-hover" : ""}`} onMouseEnter={() => setActive(i)}>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-text">
                  {r.symbol} <span className="text-[10px] font-normal text-muted">{r.exchange}</span>
                </div>
                <div className="truncate text-[11px] text-muted">{r.name}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {r.tradable && (
                  <>
                    <button className="rounded-full bg-cta-buy px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => openOrder({ instrumentId: r.id, side: "BUY" })} aria-label={`Buy ${r.symbol}`}>
                      B
                    </button>
                    <button className="rounded-full bg-sell px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => openOrder({ instrumentId: r.id, side: "SELL" })} aria-label={`Sell ${r.symbol}`}>
                      S
                    </button>
                  </>
                )}
                <button
                  disabled={inList.has(r.id)}
                  className="rounded-full border border-line p-1 text-muted hover:text-text disabled:opacity-40"
                  aria-label={inList.has(r.id) ? `${r.symbol} is already in this watchlist` : `Add ${r.symbol} to watchlist`}
                  title={inList.has(r.id) ? "Already added" : "Add to watchlist"}
                  onClick={() => {
                    onAdd(r);
                    setQ("");
                  }}
                >
                  <IconPlus className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
