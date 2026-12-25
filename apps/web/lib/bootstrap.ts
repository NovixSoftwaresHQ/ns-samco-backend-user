import { api } from "./api";
import type { BankAccount, Funds, Holding, Instrument, Notification, Order, Platform, Position, Quote, TimedTrade, Watchlist, WithdrawRequest } from "./types";

export interface TerminalBootstrap {
  market: {
    instruments: Instrument[];
    quotes: Quote[];
    platform: Platform;
  };
  account: {
    funds: Funds;
    positions: Position[];
    holdings: Holding[];
    orders: Order[];
    timedTrades: TimedTrade[];
    watchlists: Watchlist[];
    notifications: Notification[];
    unread: number;
    unreadChat: number;
    bankAccount: BankAccount | null;
    withdrawRequests: WithdrawRequest[];
  };
}

let inFlight: Promise<TerminalBootstrap> | null = null;
let cachedSocketToken: string | null = null;

export function setInitialSocketToken(token: string | undefined | null): void {
  if (token) cachedSocketToken = token;
}

export function consumeInitialSocketToken(): string | null {
  const t = cachedSocketToken;
  cachedSocketToken = null;
  return t;
}

/**
 * Fetches `/bootstrap` once per terminal mount and shares the promise between
 * LiveProvider and AccountProvider so startup uses 1 HTTP call instead of 11.
 */
export function fetchTerminalBootstrap(): Promise<TerminalBootstrap> {
  if (!inFlight) {
    inFlight = api<TerminalBootstrap>("/bootstrap").finally(() => {
      // Allow future reloads/reconnects to fetch fresh data after this batch finishes.
      setTimeout(() => {
        inFlight = null;
      }, 500);
    });
  }
  return inFlight;
}

export function landingOrigin(): string {
  if (process.env.NEXT_PUBLIC_LANDING_URL) return process.env.NEXT_PUBLIC_LANDING_URL.replace(/\/+$/, "");
  if (typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")) {
    return "http://localhost:5173";
  }
  return "https://ns-samco-clone-ten.vercel.app";
}
