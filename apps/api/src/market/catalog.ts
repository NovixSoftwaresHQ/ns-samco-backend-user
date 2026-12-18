import type { Exchange, Segment } from "../generated/prisma/enums.ts";

/**
 * Seed catalogue for the simulated market. Prices are SIMULATED starting points
 * for practice, not live exchange quotes. Contract sizes mirror common Indian
 * contract conventions so margin and P&L arithmetic feel familiar.
 */
export interface CatalogEntry {
  symbol: string;
  name: string;
  exchange: Exchange;
  segment: Segment;
  series: "EQ" | "FUT" | "INDEX";
  tickSize: string;
  lotLabel: string;
  multiplier: string;
  priceUnit: string;
  displayDecimals: number;
  basePrice: string;
  volatilityBps: number;
  marginIntradayBps: number;
  marginCarryBps: number;
  maxQuantity: number;
}

const equity = (symbol: string, name: string, basePrice: string, volatilityBps = 2400): CatalogEntry => ({
  symbol,
  name,
  exchange: "NSE",
  segment: "EQUITY",
  series: "EQ",
  tickSize: "0.05",
  lotLabel: "share",
  multiplier: "1",
  priceUnit: "₹ per share",
  displayDecimals: 2,
  basePrice,
  volatilityBps,
  marginIntradayBps: 2000,
  marginCarryBps: 10000,
  maxQuantity: 100000,
});

export const CATALOG: CatalogEntry[] = [
  // Indices (display only, not tradable)
  { symbol: "NIFTY 50", name: "Nifty 50 Index", exchange: "NSE", segment: "INDEX", series: "INDEX", tickSize: "0.05", lotLabel: "-", multiplier: "1", priceUnit: "points", displayDecimals: 2, basePrice: "26150", volatilityBps: 1300, marginIntradayBps: 10000, marginCarryBps: 10000, maxQuantity: 1 },
  { symbol: "SENSEX", name: "S&P BSE Sensex", exchange: "BSE", segment: "INDEX", series: "INDEX", tickSize: "0.01", lotLabel: "-", multiplier: "1", priceUnit: "points", displayDecimals: 2, basePrice: "85600", volatilityBps: 1300, marginIntradayBps: 10000, marginCarryBps: 10000, maxQuantity: 1 },
  { symbol: "NIFTY BANK", name: "Nifty Bank Index", exchange: "NSE", segment: "INDEX", series: "INDEX", tickSize: "0.05", lotLabel: "-", multiplier: "1", priceUnit: "points", displayDecimals: 2, basePrice: "59200", volatilityBps: 1600, marginIntradayBps: 10000, marginCarryBps: 10000, maxQuantity: 1 },

  // Commodities (MCX-style futures)
  { symbol: "GOLD", name: "Gold Futures · 1 kg lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "1", lotLabel: "lot (1 kg)", multiplier: "100", priceUnit: "₹ per 10 g", displayDecimals: 2, basePrice: "130450", volatilityBps: 1400, marginIntradayBps: 500, marginCarryBps: 1000, maxQuantity: 20 },
  { symbol: "GOLDM", name: "Gold Mini Futures · 100 g lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "1", lotLabel: "lot (100 g)", multiplier: "10", priceUnit: "₹ per 10 g", displayDecimals: 2, basePrice: "130380", volatilityBps: 1400, marginIntradayBps: 500, marginCarryBps: 1000, maxQuantity: 50 },
  { symbol: "SILVER", name: "Silver Futures · 30 kg lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "1", lotLabel: "lot (30 kg)", multiplier: "30", priceUnit: "₹ per kg", displayDecimals: 2, basePrice: "165200", volatilityBps: 2500, marginIntradayBps: 600, marginCarryBps: 1200, maxQuantity: 20 },
  { symbol: "SILVERM", name: "Silver Mini Futures · 5 kg lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "1", lotLabel: "lot (5 kg)", multiplier: "5", priceUnit: "₹ per kg", displayDecimals: 2, basePrice: "165120", volatilityBps: 2500, marginIntradayBps: 600, marginCarryBps: 1200, maxQuantity: 50 },
  { symbol: "CRUDEOIL", name: "Crude Oil Futures · 100 bbl lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "1", lotLabel: "lot (100 bbl)", multiplier: "100", priceUnit: "₹ per barrel", displayDecimals: 2, basePrice: "5640", volatilityBps: 3500, marginIntradayBps: 900, marginCarryBps: 1800, maxQuantity: 50 },
  { symbol: "NATURALGAS", name: "Natural Gas Futures · 1250 mmBtu lot", exchange: "MCX", segment: "COMMODITY", series: "FUT", tickSize: "0.1", lotLabel: "lot (1250 mmBtu)", multiplier: "1250", priceUnit: "₹ per mmBtu", displayDecimals: 2, basePrice: "385.4", volatilityBps: 5000, marginIntradayBps: 1200, marginCarryBps: 2400, maxQuantity: 50 },

  // Currency (exchange-traded currency futures style)
  { symbol: "USDINR", name: "US Dollar / Indian Rupee Futures · $1000 lot", exchange: "CDS", segment: "CURRENCY", series: "FUT", tickSize: "0.0025", lotLabel: "lot ($1,000)", multiplier: "1000", priceUnit: "₹ per US$", displayDecimals: 4, basePrice: "90.2500", volatilityBps: 500, marginIntradayBps: 150, marginCarryBps: 300, maxQuantity: 500 },
  { symbol: "EURINR", name: "Euro / Indian Rupee Futures · €1000 lot", exchange: "CDS", segment: "CURRENCY", series: "FUT", tickSize: "0.0025", lotLabel: "lot (€1,000)", multiplier: "1000", priceUnit: "₹ per €", displayDecimals: 4, basePrice: "104.5200", volatilityBps: 700, marginIntradayBps: 200, marginCarryBps: 400, maxQuantity: 500 },
  { symbol: "GBPINR", name: "Pound / Indian Rupee Futures · £1000 lot", exchange: "CDS", segment: "CURRENCY", series: "FUT", tickSize: "0.0025", lotLabel: "lot (£1,000)", multiplier: "1000", priceUnit: "₹ per £", displayDecimals: 4, basePrice: "119.8500", volatilityBps: 800, marginIntradayBps: 200, marginCarryBps: 400, maxQuantity: 500 },
  { symbol: "JPYINR", name: "Yen / Indian Rupee Futures · ¥100,000 lot", exchange: "CDS", segment: "CURRENCY", series: "FUT", tickSize: "0.0025", lotLabel: "lot (¥100,000)", multiplier: "1000", priceUnit: "₹ per ¥100", displayDecimals: 4, basePrice: "58.2000", volatilityBps: 900, marginIntradayBps: 250, marginCarryBps: 500, maxQuantity: 500 },

  // Equities (cash market style)
  equity("RELIANCE", "Reliance Industries", "1542.30"),
  equity("TCS", "Tata Consultancy Services", "3152.80", 2200),
  equity("HDFCBANK", "HDFC Bank", "1001.45", 2000),
  equity("INFY", "Infosys", "1561.20", 2400),
  equity("ICICIBANK", "ICICI Bank", "1391.60", 2200),
  equity("SBIN", "State Bank of India", "962.35", 2600),
  equity("BHARTIARTL", "Bharti Airtel", "2094.10", 2200),
  equity("ITC", "ITC", "405.75", 1800),
  equity("LT", "Larsen & Toubro", "4021.50", 2400),
  equity("TATASTEEL", "Tata Steel", "170.45", 3200),
  equity("AXISBANK", "Axis Bank", "1268.90", 2600),
  equity("HINDUNILVR", "Hindustan Unilever", "2402.15", 1800),
];

/**
 * Linked instruments track a parent (same underlying / highly correlated index):
 * child price = parent price x (child base / parent base) x small basis noise.
 */
export const LINKED: Record<string, string> = {
  GOLDM: "GOLD",
  SILVERM: "SILVER",
  SENSEX: "NIFTY 50",
};

/** Watchlists created for every new account (slot -> symbols). */
export const DEFAULT_WATCHLISTS: { slot: number; name: string; symbols: string[] }[] = [
  { slot: 1, name: "Commodities & FX", symbols: ["GOLD", "GOLDM", "SILVERM", "CRUDEOIL", "USDINR", "EURINR", "GBPINR", "NIFTY 50", "SENSEX"] },
  { slot: 2, name: "Large caps", symbols: ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "ITC", "LT"] },
  { slot: 3, name: "Watchlist 3", symbols: [] },
  { slot: 4, name: "Watchlist 4", symbols: [] },
  { slot: 5, name: "Watchlist 5", symbols: [] },
];

export const DEFAULT_STARTING_CAPITAL = "1000000.00";
