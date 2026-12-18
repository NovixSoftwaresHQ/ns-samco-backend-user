export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/samco-mark.png"
      alt="Samco"
      width={size}
      height={size}
      className="shrink-0 object-contain drop-shadow-[0_2px_8px_rgba(59,130,246,0.35)]"
      style={{ width: size, height: size }}
    />
  );
}

/** Pinwheel mark matching ns-samco-clone */
export function SamcoPinwheel({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="currentColor" aria-hidden="true">
      <path d="M3 4h7l6 8-4 4z" />
      <path d="M29 4h-7l-6 8 4 4z" opacity=".9" />
      <path d="M3 28h7l6-8-4-4z" opacity=".9" />
      <path d="M22 28h7l-9-12-4 4z" />
    </svg>
  );
}

export function Logo({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  inverted?: boolean;
  className?: string;
}) {
  if (compact) return <LogoMark size={28} />;
  return (
    <span className={`inline-flex shrink-0 flex-col leading-none select-none ${className}`}>
      <span className="flex items-center gap-0.5 text-[18px] font-extrabold tracking-tight sm:text-[20px]">
        <SamcoPinwheel className="h-[18px] w-[18px] sm:h-[20px] sm:w-[20px]" />
        SAMCO
      </span>
      <span className="mt-0.5 flex items-center gap-1 text-[8.5px] font-extrabold tracking-wide italic opacity-95 sm:text-[9px]">
        TRADING APP
        <svg viewBox="0 0 10 10" className="h-2 w-2" fill="currentColor" aria-hidden="true">
          <path d="M2 1l6 4-6 4z" />
        </svg>
      </span>
    </span>
  );
}
