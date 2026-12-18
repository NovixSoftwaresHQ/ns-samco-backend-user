import { STATUS_LABEL } from "@/lib/format";

export function StatusBadge({ status }: { status: string }) {
  const cls =
    status === "COMPLETE"
      ? "bg-[color-mix(in_srgb,var(--up)_14%,transparent)] text-up"
      : status === "REJECTED"
        ? "bg-sell-soft text-down"
        : status === "CANCELLED"
          ? "bg-pill-idle text-muted"
          : "bg-buy-soft text-brand-2";
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}
