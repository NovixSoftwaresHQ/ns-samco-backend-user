export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="aurum-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e7c172" />
          <stop offset="1" stopColor="#b7862c" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="#0f2a5c" />
      <path d="M7 23 L13.5 9.5 Q16 5 18.5 9.5 L25 23" fill="none" stroke="url(#aurum-g)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.5 18.5 L15 15.5 L18 17.5 L22.5 13" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ compact = false, inverted = false }: { compact?: boolean; inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      {!compact && (
        <span className="leading-none">
          <span className={`block text-[15px] font-bold tracking-tight ${inverted ? "text-white" : "text-brand"}`}>Aurum</span>
          <span className="block text-[10px] font-semibold tracking-[0.12em] text-gold uppercase">Paper Trading</span>
        </span>
      )}
    </span>
  );
}
