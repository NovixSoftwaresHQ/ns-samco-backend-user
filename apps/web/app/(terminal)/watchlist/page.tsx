"use client";

import { Watchlist } from "@/components/terminal/Watchlist";

/** Full-screen watchlist for small screens (on desktop it is always in the sidebar). */
export default function WatchlistPage() {
  return <Watchlist className="h-full" />;
}
