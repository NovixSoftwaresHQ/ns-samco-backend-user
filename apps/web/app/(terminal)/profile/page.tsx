"use client";

import { useState } from "react";
import { inputClass } from "@/components/auth/AuthShell";
import { useSession } from "@/components/providers/SessionProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { ThemeToggle } from "@/components/terminal/Header";
import { Card, SplitCanvasHeader } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import type { User } from "@/lib/types";

export default function ProfilePage() {
  const { user, setUser, logout } = useSession();
  const toast = useToast();
  const [name, setName] = useState(user.displayName);
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwError, setPwError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"name" | "pw" | null>(null);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setBusy("name");
    try {
      const r = await api<{ user: User }>("/auth/profile", { method: "PATCH", body: { displayName: name } });
      setUser(r.user);
      toast({ tone: "success", title: "Profile updated" });
    } catch (err) {
      toast({ tone: "error", title: "Could not update profile", body: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy("pw");
    setPwError(null);
    try {
      await api("/auth/change-password", { method: "POST", body: pw });
      setPw({ currentPassword: "", newPassword: "" });
      toast({ tone: "success", title: "Password changed", body: "Other devices have been signed out." });
    } catch (err) {
      setPwError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Profile & settings"
        subtitle="Manage your display name, password, and display preferences."
      />
      <div className="mx-auto -mt-7 max-w-[900px] space-y-4 px-4 lg:px-6">
        <Card title="Account">
          <dl className="grid gap-4 px-5 py-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">Client ID</dt>
              <dd className="num font-semibold">{user.clientCode}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">E-mail</dt>
              <dd className="font-medium break-all">{user.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Account type</dt>
              <dd className="font-medium">Paper trading (virtual)</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Member since</dt>
              <dd className="font-medium">{fmtDate(user.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Time zone</dt>
              <dd className="font-medium">India Standard Time (IST)</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Theme</dt>
              <dd>
                <ThemeToggle />
              </dd>
            </div>
          </dl>
          <form onSubmit={saveName} className="flex flex-wrap items-end gap-3 border-t border-line px-5 py-4">
            <label className="block min-w-[240px] flex-1">
              <span className="mb-1 block text-xs text-muted">Display name</span>
              <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </label>
            <button className="rounded-full bg-cta-buy px-5 py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60" disabled={busy === "name" || name.trim().length < 2 || name === user.displayName}>
              Save
            </button>
          </form>
        </Card>

        <Card title="Change password">
          <form onSubmit={changePassword} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="block">
              <span className="mb-1 block text-xs text-muted">Current password</span>
              <input className={inputClass} type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">New password (10+ chars, letter & number)</span>
              <input className={inputClass} type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
            </label>
            <button className="rounded-full bg-cta-buy px-5 py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60" disabled={busy === "pw" || !pw.currentPassword || !pw.newPassword}>
              Update
            </button>
            {pwError && (
              <p role="alert" className="text-down sm:col-span-3">
                {pwError}
              </p>
            )}
          </form>
        </Card>

        <Card title="About this platform">
          <div className="space-y-2 px-5 py-4 text-muted">
            <p>Aurum is a paper-trading simulator. All balances are virtual and all prices come from a market-wide simulator that is identical for every user. Nothing here is investment advice, and no order reaches a real exchange.</p>
            <p>Charts use TradingView Lightweight Charts™.</p>
          </div>
          <div className="border-t border-line px-5 py-3">
            <button className="rounded-full border border-sell/35 bg-sell-soft px-5 py-2 text-[13px] font-semibold text-sell transition hover:brightness-95" onClick={() => void logout()}>
              Log out
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}
