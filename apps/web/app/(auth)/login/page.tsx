"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { api, errorMessage } from "@/lib/api";
import { landingOrigin } from "@/lib/bootstrap";
import type { User } from "@/lib/types";

function AdminLoginScreen() {
  const params = useSearchParams();
  const nextParam = params.get("next");
  const isAdminFlow = params.get("admin") === "1" || (nextParam?.startsWith("/admin") ?? false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAdminFlow) {
      window.location.replace(`${landingOrigin()}/#/login`);
    }
  }, [isAdminFlow]);

  if (!isAdminFlow) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#040A1E] text-sm text-white/80">
        Redirecting to Samco Login…
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/login", { method: "POST", body: { email, password } });
      window.location.assign(user.role === "ADMIN" ? "/admin" : "/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_at_25%_18%,#153590_0%,#0A1440_48%,#050B24_100%)] px-4 text-white">
      <div className="w-full max-w-[400px] rounded-[24px] border border-white/15 bg-white/[0.08] p-7 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3">
          <Logo />
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-blue-100">
            Admin
          </span>
        </div>
        <h1 className="mt-6 text-xl font-bold">Admin Console Sign In</h1>
        <p className="mt-1 text-xs text-white/75">Sign in with your administrator credentials.</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-white/80">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@aurum.local"
              autoComplete="username"
              required
              className="w-full rounded-xl bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-blue-400"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-white/80">Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              required
              className="w-full rounded-xl bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-blue-400"
            />
          </label>

          {error && <p className="rounded-lg bg-red-500/20 px-3 py-2 text-xs font-medium text-red-200">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-[#2563EB] py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Open Admin Console"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#040A1E]" />}>
      <AdminLoginScreen />
    </Suspense>
  );
}
