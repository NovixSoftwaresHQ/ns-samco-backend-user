"use client";

import { useMemo } from "react";
import { quotesStore, useQuotesVersion } from "./quotes-store";
import type { Holding, Position } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Display-only live mark-to-market computed from streaming quotes. The server
 * remains authoritative for realised P&L, margins and balances.
 */
export function useLivePositions(positions: Position[]) {
  const version = useQuotesVersion();
  return useMemo(() => {
    let unrealized = 0;
    let realized = 0;
    const rows = positions.map((p) => {
      const q = quotesStore.get(p.instrumentId);
      const ltp = q ? Number(q.ltp) : p.ltp ? Number(p.ltp) : Number(p.averagePrice);
      const mult = Number(p.multiplier);
      const mtm = p.netQuantity === 0 ? 0 : round2((ltp - Number(p.averagePrice)) * p.netQuantity * mult);
      const real = Number(p.realizedPnl);
      unrealized += mtm;
      realized += real;
      return { ...p, liveLtp: ltp, mtm, total: round2(mtm + real), changePct: q?.changePct ?? null };
    });
    return { rows, unrealized: round2(unrealized), realized: round2(realized), total: round2(unrealized + realized) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, version]);
}

export function useLiveHoldings(holdings: Holding[]) {
  const version = useQuotesVersion();
  return useMemo(() => {
    let invested = 0;
    let current = 0;
    let day = 0;
    const rows = holdings.map((h) => {
      const q = quotesStore.get(h.instrumentId);
      const ltp = q ? Number(q.ltp) : Number(h.ltp ?? h.averagePrice);
      const prev = q ? Number(q.prevClose) : Number(h.prevClose ?? ltp);
      const inv = Number(h.investedValue);
      const cur = round2(ltp * h.quantity);
      const pnl = round2(cur - inv);
      const dayChg = round2((ltp - prev) * h.quantity);
      invested += inv;
      current += cur;
      day += dayChg;
      return { ...h, liveLtp: ltp, current: cur, pnlLive: pnl, pnlPctLive: inv ? (pnl / inv) * 100 : 0, dayChg, dayPct: prev ? ((ltp - prev) / prev) * 100 : 0 };
    });
    const pnl = round2(current - invested);
    return { rows, invested: round2(invested), current: round2(current), pnl, pnlPct: invested ? (pnl / invested) * 100 : 0, day: round2(day) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdings, version]);
}
