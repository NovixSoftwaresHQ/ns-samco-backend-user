"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/api";
import { landingOrigin, setInitialSocketToken } from "@/lib/bootstrap";
import type { Role, User } from "@/lib/types";

interface SessionValue {
  user: User;
  setUser: (u: User) => void;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

const handoffExchanges = new Map<string, Promise<{ user: User; socketToken?: string }>>();
let pendingHandoffPromise: Promise<{ user: User; socketToken?: string }> | null = null;

function exchangeHandoffOnce(token: string) {
  let promise = handoffExchanges.get(token);
  if (!promise) {
    promise = api<{ user: User; socketToken?: string }>("/auth/exchange-handoff", {
      method: "POST",
      body: { token },
    });
    handoffExchanges.set(token, promise);
  }
  pendingHandoffPromise = promise;
  return promise;
}

/** Loads the signed-in user (or exchanges a landing-page handoff token) and keeps each role inside its own dashboard. */
export function SessionProvider({ role, children }: { role: Role; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const handoff = params?.get("handoff");

    const loadAuth = handoff
      ? exchangeHandoffOnce(handoff)
      : pendingHandoffPromise ?? api<{ user: User; socketToken?: string }>("/auth/me");

    if (handoff && typeof window !== "undefined") {
      params!.delete("handoff");
      const cleanQuery = params!.toString();
      const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
    }

    loadAuth
      .then(({ user, socketToken }) => {
        if (cancelled) return;
        pendingHandoffPromise = null;
        setInitialSocketToken(socketToken);
        if (user.role !== role) {
          router.replace(user.role === "ADMIN" ? "/admin" : "/dashboard");
          return;
        }
        setUser(user);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          if (role === "ADMIN") {
            router.replace(`/login?admin=1&next=${encodeURIComponent(pathname)}`);
          } else {
            window.location.replace(`${landingOrigin()}/#/login`);
          }
        } else {
          setError(err instanceof Error ? err.message : "Could not load your session");
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", body: {} });
    } finally {
      if (role === "ADMIN") {
        router.replace("/login?admin=1");
      } else {
        window.location.replace(`${landingOrigin()}/#/login`);
      }
    }
  }, [role, router]);

  const value = useMemo(() => (user ? { user, setUser, logout } : null), [user, logout]);

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center p-6">
        <div className="max-w-sm rounded-lg border border-line bg-panel p-6 text-center">
          <p className="font-semibold">Unable to connect</p>
          <p className="mt-1 text-muted">{error}</p>
          <button className="mt-4 rounded-md bg-buy px-4 py-2 font-medium text-white" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (!value) {
    return (
      <div className="flex h-screen items-center justify-center text-muted" role="status" aria-live="polite">
        <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-buy" aria-hidden />
        Loading your workspace…
      </div>
    );
  }
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
