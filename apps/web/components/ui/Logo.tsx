export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/samco-mark.png"
      alt="Samco"
      width={size}
      height={size}
      className="shrink-0 object-contain"
      style={{ width: size, height: size }}
    />
  );
}

export function Logo({ compact = false, className = "h-7 w-auto sm:h-8" }: { compact?: boolean; inverted?: boolean; className?: string }) {
  if (compact) return <LogoMark size={26} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/samco2.png"
      alt="Samco — The Wealthy Habit"
      className={`shrink-0 object-contain ${className}`}
    />
  );
}
