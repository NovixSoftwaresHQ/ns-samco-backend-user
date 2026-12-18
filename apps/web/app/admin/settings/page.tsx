"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { ReasonDialog } from "@/components/admin/ReasonDialog";
import { useToast } from "@/components/providers/ToastProvider";
import { Card, Spinner } from "@/components/ui/Empty";
import { api } from "@/lib/api";
import { fmtDateTime, fmtMoney } from "@/lib/format";

interface Settings {
  marketStatus: "OPEN" | "CLOSED";
  startingCapital: string;
  defaultOutcomeMode: "NORMAL" | "WIN" | "LOSS";
  defaultOutcomeAmount: string;
  announcement: string | null;
  revision: number;
  updatedAt: string;
}

type Pending = {
  label: string;
  description: string;
  patch: Partial<Pick<Settings, "marketStatus" | "startingCapital" | "defaultOutcomeMode" | "defaultOutcomeAmount" | "announcement">>;
  tone?: "danger";
};

export default function AdminSettingsPage() {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [capital, setCapital] = useState("");
  const [outcomeMode, setOutcomeMode] = useState<"NORMAL" | "WIN" | "LOSS">("NORMAL");
  const [outcomeAmount, setOutcomeAmount] = useState("0.00");
  const [announcement, setAnnouncement] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(
    () =>
      api<{ settings: Settings }>("/admin/settings").then(({ settings }) => {
        setS(settings);
        setCapital(settings.startingCapital);
        setOutcomeMode(settings.defaultOutcomeMode);
        setOutcomeAmount(settings.defaultOutcomeAmount);
        setAnnouncement(settings.announcement ?? "");
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!s) return <Spinner />;
  const open = s.marketStatus === "OPEN";

  return (
    <div className="mx-auto max-w-[900px] space-y-4 p-4 lg:p-6">
      <PageHeader title="Market & settings" subtitle={`Revision ${s.revision} · last changed ${fmtDateTime(s.updatedAt)}`} />

      <Card title="Market session">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div>
            <p className="flex items-center gap-2 text-lg font-semibold">
              <span className={`h-2.5 w-2.5 rounded-full ${open ? "bg-up" : "bg-faint"}`} aria-hidden />
              Market is {open ? "open" : "closed"}
            </p>
            <p className="mt-1 max-w-lg text-muted">
              {open
                ? "Simulated prices are moving and orders execute. Closing the market pauses all instruments for everyone; new orders are rejected and pending orders wait."
                : "Prices are frozen for everyone. Users can view their portfolio and cancel pending orders, but new orders are rejected."}
            </p>
          </div>
          <button
            className={`rounded-md px-4 py-2 font-semibold text-white ${open ? "bg-sell" : "bg-buy"}`}
            onClick={() =>
              setPending({
                label: open ? "Close the market" : "Open the market",
                description: open ? "Prices freeze and new orders are rejected for all users until the market is reopened." : "Prices resume moving and orders are accepted for all users.",
                patch: { marketStatus: open ? "CLOSED" : "OPEN" },
                tone: open ? "danger" : undefined,
              })
            }
          >
            {open ? "Close market" : "Open market"}
          </button>
        </div>
      </Card>

      <Card title="Starting virtual capital">
        <form
          className="flex flex-wrap items-end gap-3 px-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPending({
              label: "Change starting capital",
              description: `New accounts and any future reset will start with ${fmtMoney(capital)}. Existing balances are not changed.`,
              patch: { startingCapital: capital },
            });
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Amount (₹)</span>
            <input className="num w-56 rounded-md border border-line bg-panel px-3 py-2" inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value.replace(/[^\d.]/g, ""))} />
          </label>
          <button className="rounded-md bg-buy px-4 py-2 font-semibold text-white disabled:opacity-60" disabled={!capital || Number(capital) === Number(s.startingCapital)}>
            Save
          </button>
          <p className="w-full text-xs text-faint">Applies to new accounts and future resets.</p>
        </form>
      </Card>

      <Card title="Default trade outcome (applies to inheriting users)">
        <form
          className="flex flex-wrap items-end gap-3 px-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPending({
              label: "Update default trade outcome",
              description: `Users inheriting the platform default will execute in ${outcomeMode} mode${Number(outcomeAmount) > 0 ? ` (${fmtMoney(outcomeAmount)} dummy coins per trade)` : ""}.`,
              patch: { defaultOutcomeMode: outcomeMode, defaultOutcomeAmount: outcomeAmount || "0" },
              tone: outcomeMode === "LOSS" ? "danger" : undefined,
            });
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Default outcome mode</span>
            <select
              value={outcomeMode}
              onChange={(e) => setOutcomeMode(e.target.value as typeof outcomeMode)}
              className="rounded-md border border-line bg-panel px-3 py-2"
            >
              <option value="NORMAL">Normal (market price)</option>
              <option value="WIN">Win (add dummy coins by default)</option>
              <option value="LOSS">Loss (deduct dummy coins by default)</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Dummy coins per trade (₹, 0 = auto 1%)</span>
            <input
              className="num w-48 rounded-md border border-line bg-panel px-3 py-2"
              inputMode="decimal"
              disabled={outcomeMode === "NORMAL"}
              value={outcomeAmount}
              onChange={(e) => setOutcomeAmount(e.target.value.replace(/[^\d.]/g, ""))}
            />
          </label>
          <button className="rounded-md bg-buy px-4 py-2 font-semibold text-white">Save</button>
          <p className="w-full text-xs text-faint">
            Individual users can also be overridden on their user detail page (/admin/users/[id]).
          </p>
        </form>
      </Card>

      <Card title="Announcement banner">
        <form
          className="space-y-3 px-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPending({
              label: announcement.trim() ? "Publish announcement" : "Remove announcement",
              description: announcement.trim() ? `All users will see: “${announcement.trim()}”` : "The banner will be removed for all users.",
              patch: { announcement: announcement.trim() || null },
            });
          }}
        >
          <textarea className="w-full rounded-md border border-line bg-panel px-3 py-2" rows={2} maxLength={280} value={announcement} onChange={(e) => setAnnouncement(e.target.value)} placeholder="e.g. Scheduled maintenance at 22:00 IST" />
          <div className="flex items-center justify-between">
            <span className="num text-xs text-faint">{announcement.length}/280</span>
            <button className="rounded-md bg-buy px-4 py-2 font-semibold text-white disabled:opacity-60" disabled={(announcement.trim() || null) === s.announcement}>
              {announcement.trim() ? "Publish" : "Remove"}
            </button>
          </div>
        </form>
      </Card>

      {pending && (
        <ReasonDialog
          title={pending.label}
          description={pending.description}
          confirmLabel="Confirm"
          tone={pending.tone}
          onClose={() => setPending(null)}
          onConfirm={async (reason) => {
            try {
              await api("/admin/settings", { method: "PATCH", body: { ...pending.patch, revision: s.revision, reason } });
              toast({ tone: "success", title: "Settings saved" });
            } finally {
              await load();
            }
          }}
        />
      )}
    </div>
  );
}
