"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { KycOnboarding } from "@/components/auth/KycOnboarding";
import { api, errorMessage } from "@/lib/api";
import type { User } from "@/lib/types";

function safeNext(next: string | null, role: string): string {
  const fallback = role === "ADMIN" ? "/admin" : "/dashboard";
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  if (role === "ADMIN" && !next.startsWith("/admin")) return fallback;
  if (role === "USER" && next.startsWith("/admin")) return fallback;
  return next;
}

function SamcoWordmark() {
  return (
    <div className="flex items-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/samco2.png" alt="Samco — The Wealthy Habit" className="h-9 w-auto object-contain sm:h-10" />
    </div>
  );
}

function LoginScreen() {
  const params = useSearchParams();
  const [authMode, setAuthMode] = useState<"phone" | "email">(() => (params.get("mode") === "email" ? "email" : "phone"));

  // Phone + WhatsApp OTP / KYC states
  const [step, setStep] = useState<"phone" | "otp" | "kyc" | "reviewing">("phone");
  const [mobileInput, setMobileInput] = useState("");
  const [checkedPhone, setCheckedPhone] = useState("");
  const [existingName, setExistingName] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [reviewUser, setReviewUser] = useState<{ user: User; message: string } | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);

  // Email / Admin fallback login states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [showPass, setShowPass] = useState(false);

  async function handleGetOtp(e: React.FormEvent) {
    e.preventDefault();
    const digits = mobileInput.replace(/\D/g, "");
    if (!/^\d{10}$/.test(digits)) {
      setPhoneError("Enter a valid 10-digit mobile number.");
      return;
    }
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      const res = await api<{
        exists: boolean;
        phone: string;
        status: "ACTIVE" | "PENDING" | "SUSPENDED" | null;
        displayName: string | null;
      }>("/auth/phone/check", {
        method: "POST",
        body: { phone: digits },
      });
      setCheckedPhone(res.phone);
      setExistingName(res.displayName);
      if (res.exists) {
        if (res.status === "PENDING") {
          setPhoneError("We are reviewing your account and it will soon be activated!");
          setPhoneBusy(false);
          return;
        }
        if (res.status === "SUSPENDED") {
          setPhoneError("This account is suspended. Please contact support.");
          setPhoneBusy(false);
          return;
        }
        setOtp("");
        setStep("otp");
      } else {
        setStep("kyc");
      }
    } catch (err) {
      setPhoneError(errorMessage(err));
    } finally {
      setPhoneBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!otp.trim()) {
      setPhoneError("Enter the OTP received on WhatsApp.");
      return;
    }
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/phone/verify-otp", {
        method: "POST",
        body: { phone: checkedPhone, otp: otp.trim() },
      });
      window.location.assign(safeNext(params.get("next"), user.role));
    } catch (err) {
      setPhoneError(errorMessage(err));
      setPhoneBusy(false);
    }
  }

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/login", { method: "POST", body: { email, password } });
      window.location.assign(safeNext(params.get("next"), user.role));
    } catch (err) {
      setEmailError(errorMessage(err));
      setEmailBusy(false);
    }
  }

  return (
    <div
      className="min-h-screen w-full text-white"
      style={{
        background: "radial-gradient(ellipse at 25% 18%, #153590 0%, #0A1440 48%, #050B24 100%)",
      }}
    >
      <div className="mx-auto flex min-h-screen max-w-[1180px] flex-col justify-between px-5 py-6 sm:px-8 lg:px-10">
        {/* Header Bar */}
        <header className="flex items-center justify-between gap-4">
          <SamcoWordmark />
          <button
            type="button"
            onClick={() => setAuthMode((m) => (m === "phone" ? "email" : "phone"))}
            className="rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-semibold text-white/90 transition hover:bg-white/20"
          >
            {authMode === "phone" ? "Admin / Email Login" : "← Mobile OTP Login"}
          </button>
        </header>

        {/* When New User KYC is active on Next.js login, show full-width focused container */}
        {step === "kyc" && authMode === "phone" ? (
          <main className="my-auto py-8">
            <div className="mx-auto max-w-[680px] rounded-[24px] border border-white/15 bg-white/[0.07] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-xl sm:p-8">
              <h2 className="mb-5 text-center text-[22px] font-bold text-white">Complete Your Demat KYC</h2>
              <KycOnboarding
                phone={checkedPhone}
                onBackToPhone={() => {
                  setStep("phone");
                  setPhoneError(null);
                }}
                onSubmitted={(user, message) => {
                  setReviewUser({ user, message });
                  setStep("reviewing");
                }}
              />
            </div>
          </main>
        ) : (
        /* Main 2-column Hero matching screenshot */
        <main className="my-auto grid items-center gap-10 py-8 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12">
          {/* Left Marketing Hero */}
          <div className="space-y-6">
            <div>
              <h1 className="max-w-[540px] text-[32px] leading-[1.16] font-bold tracking-[-0.02em] text-white sm:text-[42px]">
                Open Free Trading &amp; Demat Account with Samco
              </h1>
              <p className="mt-4 text-[16px] font-medium text-white/90 sm:text-[18px]">
                Equity &nbsp;•&nbsp; Options &nbsp;•&nbsp; Futures &nbsp;•&nbsp; ETF
              </p>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/15 bg-white/[0.04] p-4 backdrop-blur-xs">
                <p className="num text-[26px] font-bold text-white">₹0</p>
                <p className="mt-2 text-xs leading-relaxed text-white/80">
                  A/c Opening, AMC*, IPO &amp; Mutual Funds
                </p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/[0.04] p-4 backdrop-blur-xs">
                <p className="num text-[26px] font-bold text-white">₹20*</p>
                <p className="mt-2 text-xs leading-relaxed text-white/80">Brokerage on all trades</p>
              </div>
              <div className="relative rounded-2xl border border-[#3B82F6] bg-white/[0.06] p-4 shadow-[0_0_24px_rgba(37,99,235,0.22)]">
                <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap text-[#0A1128]">
                  Limited Offer
                </span>
                <p className="mt-1 text-[24px] font-bold text-white">Free</p>
                <p className="mt-1.5 text-xs leading-relaxed text-white/80">
                  Recommendations valid till 31st December 2026.
                </p>
              </div>
            </div>
          </div>

          {/* Right Glass Card */}
          <div className="rounded-[22px] border border-white/15 bg-white/[0.07] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-xl sm:p-7">
            {authMode === "email" ? (
              <form onSubmit={handleEmailLogin} className="space-y-4" noValidate>
                <h2 className="text-center text-xl font-bold text-white">Admin &amp; Email Sign In</h2>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-white/80">E-mail</label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl bg-white px-4 py-3 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-white/80">Password</label>
                  <div className="relative">
                    <input
                      type={showPass ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full rounded-xl bg-white px-4 py-3 pr-16 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((s) => !s)}
                      className="absolute inset-y-0 right-3 my-auto text-xs font-semibold text-[#4B5563]"
                    >
                      {showPass ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
                {emailError && <p className="rounded-xl bg-red-500/20 px-3 py-2 text-xs text-red-200">{emailError}</p>}
                <button
                  type="submit"
                  disabled={emailBusy || !email || !password}
                  className="w-full rounded-xl bg-[#162768] py-3 text-sm font-semibold text-white transition hover:bg-[#1e358a] disabled:opacity-50"
                >
                  {emailBusy ? "Signing in…" : "Log in"}
                </button>
              </form>
            ) : (
              <>
                <h2 className="mb-5 text-center text-[20px] leading-snug font-bold text-white">
                  Trade Smarter with Free Recommendations
                </h2>

                {step === "phone" && (
                  <form onSubmit={handleGetOtp} className="space-y-4" noValidate>
                    <div className="flex items-center rounded-xl bg-white px-3.5 py-2.5 shadow-xs">
                      <span className="num mr-2.5 border-r border-gray-200 pr-2.5 text-sm font-semibold text-[#111827]">
                        +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={mobileInput}
                        onChange={(e) => {
                          setPhoneError(null);
                          setMobileInput(e.target.value.replace(/\D/g, "").slice(0, 10));
                        }}
                        placeholder="Mobile Number*"
                        aria-label="Mobile Number"
                        className="num w-full bg-transparent text-sm font-semibold text-[#111827] placeholder:font-normal placeholder:text-[#9CA3AF] focus:outline-none"
                      />
                    </div>

                    {phoneError && (
                      <p role="alert" className="rounded-xl bg-red-500/20 px-3 py-2 text-xs text-red-200">
                        {phoneError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={phoneBusy || mobileInput.length < 10}
                      className="w-full rounded-xl bg-[#162768] py-3 text-sm font-semibold text-white transition hover:bg-[#1e358a] disabled:opacity-55"
                    >
                      {phoneBusy ? "Checking…" : "Get OTP"}
                    </button>

                    <p className="text-center text-[11px] leading-relaxed text-white/75">
                      By proceeding, you agree to our{" "}
                      <span className="underline">Privacy Policy</span> and{" "}
                      <span className="underline">Terms and Conditions</span>.
                    </p>

                    <div className="flex items-center justify-center gap-2 pt-1 text-xs font-semibold text-white">
                      <span className="text-[#FACC15]" aria-hidden="true">
                        ★★★★★
                      </span>
                      <span>4.5 | 1M+ Downloads</span>
                    </div>
                  </form>
                )}

                {step === "otp" && (
                  <form onSubmit={handleVerifyOtp} className="space-y-4" noValidate>
                    <div className="flex items-center justify-between text-xs text-white/80">
                      <span>
                        {existingName ? `${existingName} · ` : ""}
                        <strong className="num text-white">{checkedPhone}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setStep("phone");
                          setPhoneError(null);
                        }}
                        className="font-semibold text-sky-300 hover:underline"
                      >
                        Change
                      </button>
                    </div>

                    <p className="rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs text-white/85">
                      We&apos;ve notified our team to send an OTP to your WhatsApp. Enter the OTP below to verify and log in.
                    </p>

                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={12}
                      value={otp}
                      onChange={(e) => {
                        setPhoneError(null);
                        setOtp(e.target.value);
                      }}
                      placeholder="Enter WhatsApp OTP"
                      aria-label="WhatsApp OTP"
                      autoFocus
                      className="num w-full rounded-xl bg-white px-4 py-3 text-center text-base font-bold tracking-[0.25em] text-[#111827] placeholder:tracking-normal placeholder:font-normal placeholder:text-[#9CA3AF] focus:outline-none"
                    />

                    {phoneError && (
                      <p role="alert" className="rounded-xl bg-red-500/20 px-3 py-2 text-xs text-red-200">
                        {phoneError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={phoneBusy || otp.trim().length === 0}
                      className="w-full rounded-xl bg-[#10B981] py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-55"
                    >
                      {phoneBusy ? "Verifying…" : "Verify OTP & Log In"}
                    </button>
                  </form>
                )}

                {step === "kyc" && (
                  <KycOnboarding
                    phone={checkedPhone}
                    onBackToPhone={() => {
                      setStep("phone");
                      setPhoneError(null);
                    }}
                    onSubmitted={(user, message) => {
                      setReviewUser({ user, message });
                      setStep("reviewing");
                    }}
                  />
                )}

                {step === "reviewing" && reviewUser && (
                  <div className="space-y-4 text-center">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/20 text-2xl text-emerald-300">
                      ✓
                    </div>
                    <h3 className="text-lg font-bold text-white">KYC Submitted for Review</h3>
                    <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3.5 text-sm font-medium text-emerald-100">
                      {reviewUser.message}
                    </div>
                    <div className="rounded-xl border border-white/15 bg-white/10 p-3 text-xs text-white/80">
                      <p>
                        Name: <strong className="text-white">{reviewUser.user.displayName}</strong>
                      </p>
                      <p className="mt-1">
                        Client ID: <strong className="num text-white">{reviewUser.user.clientCode}</strong> · Mobile:{" "}
                        <strong className="num text-white">{reviewUser.user.phone}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStep("phone");
                        setMobileInput("");
                        setPhoneError(null);
                      }}
                      className="w-full rounded-xl bg-[#162768] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1e358a]"
                    >
                      Back to Login
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
        )}

        <footer className="text-center text-[11px] text-white/45 lg:text-left">
          Samco Trading Platform · Secured OTP &amp; KYC Verification
        </footer>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginScreen />
    </Suspense>
  );
}
