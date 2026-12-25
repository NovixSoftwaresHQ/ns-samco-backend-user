const cache = new Map<number, Intl.NumberFormat>();

function nf(decimals: number): Intl.NumberFormat {
  let f = cache.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    cache.set(decimals, f);
  }
  return f;
}

/** Formats a decimal string for display using Indian digit grouping (1,30,450.00). */
export function fmt(value: string | number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "—";
  return nf(decimals).format(n);
}

export function fmtMoney(value: string | number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${n < 0 ? "-" : ""}₹${nf(decimals).format(Math.abs(n))}`;
}

export function fmtSigned(value: string | number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${nf(decimals).format(Math.abs(n))}`;
}

export function fmtPct(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
}

/** Compact Indian units for big numbers (₹12.4L, ₹1.3Cr). */
export function fmtCompact(value: string | number): string {
  const n = Number(value);
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${nf(0).format(abs)}`;
}

export function direction(value: string | number | null | undefined): "up" | "down" | "flat" {
  const n = Number(value ?? 0);
  if (n > 0) return "up";
  if (n < 0) return "down";
  return "flat";
}

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export const fmtTime = (iso: string | null | undefined) => (iso ? timeFmt.format(new Date(iso)) : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : "—");
export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : "—");

export const PRODUCT_LABEL: Record<string, string> = { MIS: "Intraday", CNC: "Delivery", NRML: "Carry fwd", MTF: "MTF (75% Funded)" };
export const ORDER_TYPE_LABEL: Record<string, string> = { MARKET: "Market", LIMIT: "Limit", SL: "SL", SLM: "SL-M" };
export const STATUS_LABEL: Record<string, string> = {
  OPEN: "Open",
  TRIGGER_PENDING: "Trigger pending",
  COMPLETE: "Executed",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
};

/** Number of decimals implied by a tick size such as "0.0025". */
export function tickDecimals(tick: string): number {
  const [, frac] = tick.split(".");
  return frac ? frac.replace(/0+$/, "").length : 0;
}

/** Human-readable timer duration (e.g. 45 -> "45s", 90 -> "1m 30s", 3600 -> "1h"). */
export function fmtDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0) parts.push(`${s}s`);
  return parts.join(" ");
}
