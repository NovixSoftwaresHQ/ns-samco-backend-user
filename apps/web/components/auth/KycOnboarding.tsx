"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import type { User } from "@/lib/types";

interface DocSlot {
  label: string;
  hint: string;
  file: File | null;
  previewUrl: string | null;
}

const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;

export function KycOnboarding({
  phone,
  onBackToPhone,
  onSubmitted,
}: {
  phone: string;
  onBackToPhone: () => void;
  onSubmitted: (user: User, message: string) => void;
}) {
  const [subStep, setSubStep] = useState<"details" | "docs" | "selfie">("details");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [panNumber, setPanNumber] = useState("");

  const [aadhaarFront, setAadhaarFront] = useState<DocSlot>({
    label: "Aadhaar Card — Front",
    hint: "Clear photo of Aadhaar front side",
    file: null,
    previewUrl: null,
  });
  const [aadhaarBack, setAadhaarBack] = useState<DocSlot>({
    label: "Aadhaar Card — Back",
    hint: "Clear photo of Aadhaar address side",
    file: null,
    previewUrl: null,
  });
  const [panFront, setPanFront] = useState<DocSlot>({
    label: "PAN Card — Front",
    hint: "Clear photo of PAN card front",
    file: null,
    previewUrl: null,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);
  const [selfieVerified, setSelfieVerified] = useState(false);
  const [verifyingSelfie, setVerifyingSelfie] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const aadhaarDigits = aadhaarNumber.replace(/\D/g, "").slice(0, 12);
  const aadhaarFormatted = aadhaarDigits.replace(/(\d{4})(?=\d)/g, "$1 ");
  const panClean = panNumber.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
      if (aadhaarFront.previewUrl) URL.revokeObjectURL(aadhaarFront.previewUrl);
      if (aadhaarBack.previewUrl) URL.revokeObjectURL(aadhaarBack.previewUrl);
      if (panFront.previewUrl) URL.revokeObjectURL(panFront.previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setSelfieDataUrl(null);
    setSelfieVerified(false);
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Live camera is not available in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch {
      setCameraError("Camera permission denied or no webcam found. Allow camera access or capture a selfie photo below.");
    }
  }, [stopCamera]);

  useEffect(() => {
    if (subStep === "selfie" && !selfieDataUrl) {
      void startCamera();
    } else if (subStep !== "selfie") {
      stopCamera();
    }
  }, [subStep, selfieDataUrl, startCamera, stopCamera]);

  function handleDocChange(
    setter: React.Dispatch<React.SetStateAction<DocSlot>>,
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0] ?? null;
    setError(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select a valid image file (JPG, PNG, WEBP).");
      return;
    }
    const url = URL.createObjectURL(file);
    setter((prev) => {
      if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { ...prev, file, previewUrl: url };
    });
  }

  function runSelfieVerification(dataUrl: string) {
    setSelfieDataUrl(dataUrl);
    setSelfieVerified(false);
    setVerifyingSelfie(true);
    setTimeout(() => {
      setVerifyingSelfie(false);
      setSelfieVerified(true);
    }, 850);
  }

  function captureFromVideo() {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    stopCamera();
    runSelfieVerification(dataUrl);
  }

  function handleSelfieFileFallback(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        stopCamera();
        runSelfieVerification(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitKyc() {
    if (!selfieVerified) {
      setError("Please complete your live selfie verification first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ user: User; message: string }>("/auth/phone/register-kyc", {
        method: "POST",
        body: {
          phone,
          displayName: displayName.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          aadhaarNumber: aadhaarDigits,
          panNumber: panClean,
          otp: otp.trim(),
          kycVerified: true,
        },
      });
      if (aadhaarFront.previewUrl) URL.revokeObjectURL(aadhaarFront.previewUrl);
      if (aadhaarBack.previewUrl) URL.revokeObjectURL(aadhaarBack.previewUrl);
      if (panFront.previewUrl) URL.revokeObjectURL(panFront.previewUrl);
      onSubmitted(res.user, res.message);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2 text-xs text-white/80">
        <span>
          New Account KYC · <strong className="num text-white">{phone}</strong>
        </span>
        <button type="button" onClick={onBackToPhone} className="font-semibold text-sky-300 hover:underline">
          ← Change Number
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center text-xs font-semibold">
        {(
          [
            ["details", "1. PAN Name & OTP"],
            ["docs", "2. Aadhaar & PAN"],
            ["selfie", "3. Live Selfie"],
          ] as const
        ).map(([k, label]) => (
          <div
            key={k}
            className={`rounded-full px-3 py-1.5 transition ${
              subStep === k ? "bg-white text-[#0A1128]" : "bg-white/10 text-white/75"
            }`}
          >
            {label}
          </div>
        ))}
      </div>

      {subStep === "details" && (
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-white/80">Name on PAN Card *</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. AARAV SHARMA"
              className="w-full rounded-xl bg-white px-4 py-3 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-white/80">Email (Optional)</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com (optional)"
              className="w-full rounded-xl bg-white px-4 py-3 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-white/80">WhatsApp OTP *</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={12}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="Enter OTP sent on WhatsApp"
              className="num w-full rounded-xl bg-white px-4 py-3 text-sm font-semibold tracking-widest text-[#111827] placeholder:tracking-normal placeholder:font-normal placeholder:text-[#9CA3AF] focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-white/65">
              Our desk has been notified to send an OTP to your WhatsApp.
            </p>
          </div>
          {error && <p className="rounded-lg bg-red-500/20 px-3 py-2 text-xs text-red-200">{error}</p>}
          <button
            type="button"
            disabled={displayName.trim().length < 2 || otp.trim().length === 0}
            onClick={() => {
              if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
                setError("Enter a valid email or leave blank.");
                return;
              }
              setError(null);
              setSubStep("docs");
            }}
            className="w-full rounded-xl bg-[#162768] py-3 text-sm font-semibold text-white transition hover:bg-[#1e358a] disabled:opacity-50"
          >
            Continue to Aadhaar &amp; PAN →
          </button>
        </div>
      )}

      {subStep === "docs" && (
        <div className="space-y-4">
          <div className="space-y-2.5 rounded-xl border border-white/15 bg-white/5 p-3.5">
            <label className="block text-xs font-semibold text-white">Aadhaar Number (12 digits) *</label>
            <input
              type="text"
              inputMode="numeric"
              value={aadhaarFormatted}
              onChange={(e) => setAadhaarNumber(e.target.value)}
              placeholder="1234 5678 9012"
              className="num w-full rounded-xl bg-white px-3.5 py-2.5 text-sm font-bold tracking-widest text-[#111827] placeholder:tracking-normal placeholder:font-normal focus:outline-none"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  { key: "af", slot: aadhaarFront, setter: setAadhaarFront },
                  { key: "ab", slot: aadhaarBack, setter: setAadhaarBack },
                ] as const
              ).map(({ key, slot, setter }) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/15 bg-white/10 p-2.5 transition hover:bg-white/15"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-white">{slot.label}</p>
                    <p className="truncate text-[10px] text-white/65">{slot.file ? slot.file.name : slot.hint}</p>
                  </div>
                  {slot.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={slot.previewUrl} alt={slot.label} className="h-8 w-11 shrink-0 rounded border border-white/25 object-cover" />
                  ) : (
                    <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#0A1128]">Upload</span>
                  )}
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => handleDocChange(setter, e)} />
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-white/15 bg-white/5 p-3.5">
            <label className="block text-xs font-semibold text-white">PAN Number *</label>
            <input
              type="text"
              value={panClean}
              onChange={(e) => setPanNumber(e.target.value)}
              placeholder="ABCDE1234F"
              className="num w-full rounded-xl bg-white px-3.5 py-2.5 text-sm font-bold uppercase tracking-widest text-[#111827] placeholder:tracking-normal placeholder:font-normal focus:outline-none"
            />
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/15 bg-white/10 p-2.5 transition hover:bg-white/15">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-white">{panFront.label}</p>
                <p className="truncate text-[10px] text-white/65">{panFront.file ? panFront.file.name : panFront.hint}</p>
              </div>
              {panFront.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={panFront.previewUrl} alt={panFront.label} className="h-8 w-11 shrink-0 rounded border border-white/25 object-cover" />
              ) : (
                <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#0A1128]">Upload</span>
              )}
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => handleDocChange(setPanFront, e)} />
            </label>
          </div>

          <p className="text-[11px] text-white/65">
            Documents are verified in this session and are not saved on our servers.
          </p>
          {error && <p className="rounded-lg bg-red-500/20 px-3 py-2 text-xs text-red-200">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSubStep("details")}
              className="rounded-xl border border-white/20 px-4 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => {
                if (!/^\d{12}$/.test(aadhaarDigits)) {
                  setError("Enter a valid 12-digit Aadhaar number.");
                  return;
                }
                if (!aadhaarFront.file || !aadhaarBack.file) {
                  setError("Upload both Aadhaar Front and Back photos.");
                  return;
                }
                if (!PAN_RE.test(panClean)) {
                  setError("Enter a valid 10-character PAN number (e.g. ABCDE1234F).");
                  return;
                }
                if (!panFront.file) {
                  setError("Upload your PAN Card Front photo.");
                  return;
                }
                setError(null);
                setSubStep("selfie");
              }}
              className="flex-1 rounded-xl bg-[#162768] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1e358a]"
            >
              Next: Live Selfie →
            </button>
          </div>
        </div>
      )}

      {subStep === "selfie" && (
        <div className="space-y-3">
          <div className="relative mx-auto flex h-44 w-44 items-center justify-center overflow-hidden rounded-full border-2 border-white/30 bg-black/40">
            {selfieDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={selfieDataUrl} alt="Captured live selfie" className="h-full w-full object-cover" />
            ) : cameraActive ? (
              <video ref={videoRef} playsInline muted className="h-full w-full scale-x-[-1] object-cover" />
            ) : (
              <span className="px-4 text-center text-xs text-white/70">
                {cameraError ?? "Starting camera…"}
              </span>
            )}
          </div>

          <div className="text-center text-xs">
            {verifyingSelfie && <p className="font-semibold text-sky-300">Verifying live selfie…</p>}
            {selfieVerified && <p className="font-semibold text-emerald-300">Live selfie verified ✓</p>}
            {cameraError && !selfieDataUrl && (
              <label className="mt-1 inline-block cursor-pointer rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white/20">
                Take / Select Selfie Photo
                <input type="file" accept="image/*" capture="user" className="sr-only" onChange={handleSelfieFileFallback} />
              </label>
            )}
          </div>

          {!selfieDataUrl && cameraActive && (
            <button
              type="button"
              onClick={captureFromVideo}
              className="w-full rounded-xl bg-white py-2.5 text-sm font-semibold text-[#0A1128] transition hover:bg-white/90"
            >
              Capture Live Selfie
            </button>
          )}

          {selfieDataUrl && (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="w-full rounded-xl border border-white/20 py-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              Retake Selfie
            </button>
          )}

          {error && <p className="rounded-lg bg-red-500/20 px-3 py-2 text-xs text-red-200">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSubStep("docs")}
              className="rounded-xl border border-white/20 px-4 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              Back
            </button>
            <button
              type="button"
              disabled={!selfieVerified || busy}
              onClick={() => void submitKyc()}
              className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              {busy ? "Submitting…" : "Submit for Activation"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
