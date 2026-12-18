/**
 * The order window already reports the synchronous outcome of an order it submits.
 * The server also emits a notification for the same fill/rejection; this registry lets
 * the notification listener skip that duplicate toast (the bell entry is still created).
 */
const recent = new Map<string, number>();
const WINDOW_MS = 5000;

export function markSubmitted(side: "BUY" | "SELL", symbol: string) {
  recent.set(`${side} ${symbol}`, Date.now());
}

/** Notification bodies look like "BUY 1 GOLDM @ 130732 (MIS)" or "BUY 20 GOLD: Insufficient funds…". */
export function wasJustSubmitted(body: string): boolean {
  const now = Date.now();
  for (const [key, at] of recent) {
    if (now - at > WINDOW_MS) {
      recent.delete(key);
      continue;
    }
    const [side, symbol] = key.split(" ");
    if (new RegExp(`^${side} \\d+ ${symbol!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ :]`).test(body)) return true;
  }
  return false;
}
