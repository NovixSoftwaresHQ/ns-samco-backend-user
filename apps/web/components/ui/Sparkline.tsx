import { useId } from "react";

/** Compact SVG area/line sparkline for high-density watchlist and mover rows. */
export function Sparkline({
  points,
  direction,
  width = 58,
  height = 22,
  filled = true,
  className = "",
}: {
  points: number[];
  direction: "up" | "down" | "flat";
  width?: number;
  height?: number;
  filled?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const stroke = direction === "up" ? "var(--up)" : direction === "down" ? "var(--down)" : "var(--muted)";
  const padY = 2;
  const innerH = height - padY * 2;

  const coords = (() => {
    const src = points.length >= 2 ? points : points.length === 1 ? [points[0]!, points[0]!] : [1, 1];
    let min = Math.min(...src);
    let max = Math.max(...src);
    if (max === min) {
      min -= 1;
      max += 1;
    }
    return src.map((v, idx) => {
      const x = (idx / (src.length - 1)) * width;
      const y = padY + (1 - (v - min) / (max - min)) * innerH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
    });
  })();

  const linePath = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const areaPath = `${linePath} L${width},${height} L0,${height} Z`;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={`shrink-0 overflow-visible ${className}`} aria-hidden="true">
      {filled && (
        <defs>
          <linearGradient id={`spark-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
      )}
      {filled && <path d={areaPath} fill={`url(#spark-${uid})`} />}
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
