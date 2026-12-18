import { direction, fmtPct, fmtSigned } from "@/lib/format";

/** Signed change with arrow + colour (never colour alone). */
export function Change({ value, pct, decimals = 2, className = "" }: { value?: string | number | null; pct?: string | number | null; decimals?: number; className?: string }) {
  const dir = direction(pct ?? value);
  const color = dir === "up" ? "text-up" : dir === "down" ? "text-down" : "text-muted";
  const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "•";
  return (
    <span className={`num whitespace-nowrap ${color} ${className}`}>
      <span aria-hidden className="mr-0.5 text-[9px]">
        {arrow}
      </span>
      {value !== undefined && value !== null && <span>{fmtSigned(value, decimals)} </span>}
      {pct !== undefined && pct !== null && <span>{value !== undefined && value !== null ? `(${fmtPct(pct)})` : fmtPct(pct)}</span>}
    </span>
  );
}

export function Pnl({ value, className = "" }: { value: string | number | null | undefined; className?: string }) {
  const dir = direction(value);
  const color = dir === "up" ? "text-up" : dir === "down" ? "text-down" : "text-text";
  return <span className={`num ${color} ${className}`}>{fmtSigned(value, 2)}</span>;
}
