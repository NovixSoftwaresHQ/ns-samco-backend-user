"use client";

import { useSyncExternalStore } from "react";
import type { Quote } from "./types";

type Listener = () => void;

/**
 * Live quote cache with per-instrument subscriptions so a tick re-renders only
 * the rows that show that instrument. Older sequences never replace newer ones
 * (protects against duplicate / out-of-order socket deliveries).
 */
class QuotesStore {
  private readonly quotes = new Map<string, Quote>();
  private readonly previous = new Map<string, string>();
  private readonly sparkHistory = new Map<string, number[]>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly allListeners = new Set<Listener>();
  private version = 0;

  get(id: string): Quote | undefined {
    return this.quotes.get(id);
  }

  previousLtp(id: string): string | undefined {
    return this.previous.get(id);
  }

  history(id: string): number[] {
    return this.sparkHistory.get(id) ?? [];
  }

  all(): Quote[] {
    return [...this.quotes.values()];
  }

  setMany(list: Quote[]): void {
    const changed: string[] = [];
    for (const q of list) {
      const current = this.quotes.get(q.instrumentId);
      if (current && BigInt(current.sequence) > BigInt(q.sequence)) continue;
      if (current && current.sequence === q.sequence && current.ltp === q.ltp) continue;
      if (current) this.previous.set(q.instrumentId, current.ltp);
      this.quotes.set(q.instrumentId, q);

      const ltpNum = Number(q.ltp);
      if (Number.isFinite(ltpNum)) {
        const existing = this.sparkHistory.get(q.instrumentId);
        if (!existing) {
          const seed = [Number(q.prevClose), Number(q.open), (Number(q.high) + Number(q.low)) / 2, ltpNum].filter((n) => Number.isFinite(n) && n > 0);
          this.sparkHistory.set(q.instrumentId, seed.length >= 2 ? seed : [ltpNum, ltpNum]);
        } else if (existing.at(-1) !== ltpNum) {
          const next = existing.length >= 24 ? [...existing.slice(-23), ltpNum] : [...existing, ltpNum];
          this.sparkHistory.set(q.instrumentId, next);
        }
      }

      changed.push(q.instrumentId);
    }
    if (!changed.length) return;
    this.version++;
    for (const id of changed) this.listeners.get(id)?.forEach((l) => l());
    this.allListeners.forEach((l) => l());
  }

  subscribe(id: string, l: Listener): () => void {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(l);
    return () => set!.delete(l);
  }

  subscribeAll(l: Listener): () => void {
    this.allListeners.add(l);
    return () => this.allListeners.delete(l);
  }

  getVersion = () => this.version;
}

export const quotesStore = new QuotesStore();

export function useQuote(id: string | undefined): Quote | undefined {
  return useSyncExternalStore(
    (cb) => (id ? quotesStore.subscribe(id, cb) : () => undefined),
    () => (id ? quotesStore.get(id) : undefined),
    () => undefined,
  );
}

/** Re-renders on any quote change (use sparingly, e.g. for P&L totals). */
export function useQuotesVersion(): number {
  return useSyncExternalStore(
    (cb) => quotesStore.subscribeAll(cb),
    quotesStore.getVersion,
    () => 0,
  );
}
