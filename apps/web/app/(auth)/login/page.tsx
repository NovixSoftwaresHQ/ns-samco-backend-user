"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthShell, Field, inputClass } from "@/components/auth/AuthShell";
import { api, errorMessage } from "@/lib/api";
import type { User } from "@/lib/types";

function safeNext(next: string | null, role: string): string {
  const fallback = role === "ADMIN" ? "/admin" : "/dashboard";
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  if (role === "ADMIN" && !next.startsWith("/admin")) return fallback;
  if (role === "USER" && next.startsWith("/admin")) return fallback;
  return next;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/login", { method: "POST", body: { email, password } });
      router.replace(safeNext(params.get("next"), user.role));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="E-mail">
        <input className={inputClass} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      <div>
        <label htmlFor="login-password" className="mb-1.5 block text-[13px] font-medium">
          Password
        </label>
        <div className="relative">
          <input id="login-password" className={`${inputClass} pr-16`} type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button type="button" onClick={() => setShow((s) => !s)} aria-pressed={show} className="absolute inset-y-0 right-2 my-auto h-7 rounded px-2 text-xs font-medium text-muted hover:text-text">
            {show ? "Hide" : "Show"}
            <span className="sr-only"> password</span>
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-sell-soft px-3 py-2 text-down">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !email || !password} className="w-full rounded-md bg-buy py-2.5 text-[14px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60">
        {busy ? "Signing in…" : "Log in"}
      </button>
      <p className="text-center text-muted">
        New here?{" "}
        <Link href="/register" className="font-semibold text-brand-2 hover:underline">
          Open a free paper-trading account
        </Link>
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthShell title="Log in" subtitle="Welcome back. Your virtual portfolio is waiting.">
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
