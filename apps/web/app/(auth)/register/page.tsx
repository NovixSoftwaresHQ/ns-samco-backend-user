"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthShell, Field, inputClass } from "@/components/auth/AuthShell";
import { api, ApiError, errorMessage } from "@/lib/api";

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({ displayName: "", email: "", password: "" });
  const [ack, setAck] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const strong = form.password.length >= 10 && /[A-Za-z]/.test(form.password) && /\d/.test(form.password);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await api("/auth/register", { method: "POST", body: { ...form, acceptTerms: ack } });
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      }
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Open a paper-trading account" subtitle="Free, instant, and no real money involved.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" error={errors.displayName}>
          <input className={inputClass} autoComplete="name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required maxLength={80} />
        </Field>
        <Field label="E-mail" error={errors.email}>
          <input className={inputClass} type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </Field>
        <Field label="Password" error={errors.password} hint="At least 10 characters with a letter and a number.">
          <input className={inputClass} type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        </Field>
        {form.password && (
          <div className="flex items-center gap-2 text-xs" aria-live="polite">
            <span className={`h-1.5 flex-1 rounded ${strong ? "bg-up" : "bg-line-strong"}`} />
            <span className={strong ? "text-up" : "text-muted"}>{strong ? "Strong enough" : "Too weak"}</span>
          </div>
        )}
        <label className="flex items-start gap-3 rounded-md border border-line bg-panel p-3">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span className="text-[13px] leading-5 text-muted">
            I understand this is a <strong className="text-text">paper-trading simulator</strong>: balances are virtual, prices are simulated (not live exchange data), and nothing can be deposited, withdrawn or redeemed.
          </span>
        </label>
        {errors.acceptTerms && <p className="text-xs text-down">{errors.acceptTerms}</p>}
        {error && !Object.keys(errors).length && (
          <p role="alert" className="rounded-md bg-sell-soft px-3 py-2 text-down">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !ack} className="w-full rounded-md bg-buy py-2.5 text-[14px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60">
          {busy ? "Creating account…" : "Create account"}
        </button>
        <p className="text-center text-muted">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-brand-2 hover:underline">
            Log in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
