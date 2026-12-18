"use client";

import { useEffect } from "react";
import { landingOrigin } from "@/lib/bootstrap";

export default function RegisterRedirectPage() {
  useEffect(() => {
    window.location.replace(`${landingOrigin()}/#/open-account`);
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#040A1E] text-sm text-white/80">
      Redirecting to Samco Onboarding…
    </div>
  );
}
