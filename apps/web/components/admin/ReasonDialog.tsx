"use client";

import { useState, type ReactNode } from "react";
import { errorMessage } from "@/lib/api";
import { Dialog } from "../ui/Dialog";

/** Every administrative change requires a written reason, which is stored in the audit log. */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  tone = "primary",
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("Admin action");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = reason.trim().length >= 3;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="rounded-md border border-line-strong px-4 py-2 font-medium hover:bg-hover" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`rounded-md px-4 py-2 font-semibold text-white disabled:opacity-60 ${tone === "danger" ? "bg-sell" : "bg-buy"}`}
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            {busy ? "Saving…" : confirmLabel}
          </button>
        </>
      }
    >
      {description && <div className="mb-3 text-muted">{description}</div>}
      {children}
      <label className="mt-3 block">
        <span className="mb-1 block text-[13px] font-medium">Reason (recorded in the audit log)</span>
        <textarea
          className="w-full rounded-md border border-line bg-panel px-3 py-2 outline-none focus:border-buy focus:ring-2 focus:ring-buy/20"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-sell-soft px-3 py-2 text-down">
          {error}
        </p>
      )}
    </Dialog>
  );
}
