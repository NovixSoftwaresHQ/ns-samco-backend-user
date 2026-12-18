"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { api } from "@/lib/api";
import { consumeInitialSocketToken, fetchTerminalBootstrap } from "@/lib/bootstrap";
import { quotesStore } from "@/lib/quotes-store";
import type { Instrument, Platform, Quote } from "@/lib/types";

export type Connection = "connecting" | "live" | "offline";

interface LiveValue {
  instruments: Instrument[];
  byId: Map<string, Instrument>;
  bySymbol: Map<string, Instrument>;
  platform: Platform | null;
  connection: Connection;
  /** Subscribe to a server event; returns an unsubscribe function. */
  on: (event: string, handler: (data: any) => void) => () => void;
  /** Increments after every (re)connect so consumers can re-sync REST snapshots. */
  syncEpoch: number;
}

const LiveContext = createContext<LiveValue | null>(null);

export function useLive(): LiveValue {
  const v = useContext(LiveContext);
  if (!v) throw new Error("useLive outside LiveProvider");
  return v;
}

function socketUrl(): string {
  if (process.env.NEXT_PUBLIC_SOCKET_URL) return process.env.NEXT_PUBLIC_SOCKET_URL;
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}

/**
 * Market-wide data (instruments, simulated quotes, platform status) and the
 * authenticated Socket.IO connection. Rooms are chosen by the server.
 */
export function LiveProvider({ children, useBootstrap = false }: { children: ReactNode; useBootstrap?: boolean }) {
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [syncEpoch, setSyncEpoch] = useState(0);
  const socketRef = useRef<Socket | null>(null);
  const handlers = useRef(new Map<string, Set<(d: any) => void>>());

  const loadSnapshot = useCallback(async (fromBootstrap = false) => {
    if (fromBootstrap) {
      const b = await fetchTerminalBootstrap();
      setInstruments(b.market.instruments);
      quotesStore.setMany(b.market.quotes);
      setPlatform(b.market.platform);
      return;
    }
    const [inst, quotes, plat] = await Promise.all([
      api<{ items: Instrument[] }>("/market/instruments"),
      api<{ items: Quote[] }>("/market/quotes"),
      api<Platform>("/market/platform"),
    ]);
    setInstruments(inst.items);
    quotesStore.setMany(quotes.items);
    setPlatform(plat);
  }, []);

  useEffect(() => {
    void loadSnapshot(useBootstrap).catch(() => setConnection("offline"));
    const socket = io(socketUrl(), {
      path: "/socket.io",
      withCredentials: true,
      transports: ["websocket", "polling"],
      auth: (cb) => {
        const initial = consumeInitialSocketToken();
        if (initial) {
          cb({ token: initial });
          return;
        }
        void api<{ token: string }>("/auth/socket-token")
          .then((r) => cb({ token: r.token }))
          .catch(() => cb({}));
      },
    });
    socketRef.current = socket;
    let first = true;
    socket.on("connect", () => {
      setConnection("live");
      if (!first) {
        void loadSnapshot();
        setSyncEpoch((e) => e + 1);
      }
      first = false;
    });
    socket.on("disconnect", () => setConnection("offline"));
    socket.on("connect_error", () => setConnection("offline"));
    socket.on("quotes", (list: Quote[]) => {
      quotesStore.setMany(list);
    });
    socket.on("market.status", (data: { status?: Platform["marketStatus"]; announcement?: string | null }) => {
      setPlatform((p) => (p ? { ...p, marketStatus: data.status ?? p.marketStatus, announcement: data.announcement !== undefined ? data.announcement : p.announcement } : p));
      void api<{ items: Instrument[] }>("/market/instruments").then((r) => setInstruments(r.items)).catch(() => undefined);
    });
    socket.onAny((event: string, data: unknown) => {
      handlers.current.get(event)?.forEach((h) => h(data));
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [loadSnapshot]);

  const on = useCallback((event: string, handler: (data: any) => void) => {
    let set = handlers.current.get(event);
    if (!set) handlers.current.set(event, (set = new Set()));
    set.add(handler);
    return () => set!.delete(handler);
  }, []);

  const value = useMemo<LiveValue>(() => {
    const byId = new Map(instruments.map((i) => [i.id, i]));
    const bySymbol = new Map(instruments.map((i) => [i.symbol.toUpperCase(), i]));
    return { instruments, byId, bySymbol, platform, connection, on, syncEpoch };
  }, [instruments, platform, connection, on, syncEpoch]);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
