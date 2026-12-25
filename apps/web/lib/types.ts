export type Role = "USER" | "ADMIN";

export type TradeOutcomeMode = "INHERIT" | "NORMAL" | "WIN" | "LOSS";

export interface User {
  id: string;
  email: string;
  phone?: string | null;
  displayName: string;
  clientCode: string;
  role: Role;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  tradeOutcomeMode?: TradeOutcomeMode;
  tradeOutcomeAmount?: string;
  blockedSegments?: Segment[];
  pnlGuardEnabled?: boolean;
  pnlGuardProfit?: string | null;
  pnlGuardLoss?: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export type Segment = "EQUITY" | "COMMODITY" | "CURRENCY" | "INDEX";
export type Product = "MIS" | "CNC" | "NRML" | "MTF";
export type OrderType = "MARKET" | "LIMIT" | "SL" | "SLM";
export type Side = "BUY" | "SELL";
export type OrderStatus = "OPEN" | "TRIGGER_PENDING" | "COMPLETE" | "CANCELLED" | "REJECTED";

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  exchange: string;
  segment: Segment;
  series: string;
  tradable: boolean;
  tickSize: string;
  multiplier: string;
  lotLabel: string;
  priceUnit: string;
  displayDecimals: number;
  marginIntradayBps: number;
  marginCarryBps: number;
  maxQuantity: number;
  enabled: boolean;
  halted: boolean;
  sortOrder: number;
}

export interface Quote {
  instrumentId: string;
  symbol: string;
  ltp: string;
  open: string;
  high: string;
  low: string;
  prevClose: string;
  change: string;
  changePct: string;
  sequence: string;
  updatedAt: string;
}

export interface Depth {
  simulated: true;
  bids: { price: string; quantity: number; orders: number }[];
  asks: { price: string; quantity: number; orders: number }[];
  totalBidQuantity: number;
  totalAskQuantity: number;
}

export interface Order {
  id: string;
  orderNo: string;
  instrumentId: string;
  symbol: string;
  exchange: string;
  segment: string;
  side: Side;
  product: Product;
  orderType: OrderType;
  validity: "DAY" | "IOC";
  quantity: number;
  filledQuantity: number;
  price: string | null;
  triggerPrice: string | null;
  averagePrice: string | null;
  status: OrderStatus;
  statusMessage: string | null;
  blockedMargin: string;
  placedAt: string;
  triggeredAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  version: number;
}

export interface Trade {
  id: string;
  tradeNo: string;
  orderId: string;
  orderNo: string | null;
  instrumentId: string;
  symbol: string;
  exchange: string;
  side: Side;
  product: Product;
  quantity: number;
  price: string;
  value: string;
  realizedPnl: string;
  executedAt: string;
}

export interface Position {
  id: string;
  instrumentId: string;
  symbol: string;
  exchange: string;
  segment: string;
  product: Product;
  netQuantity: number;
  averagePrice: string;
  multiplier: string;
  realizedPnl: string;
  unrealizedPnl: string;
  ltp: string | null;
  buyQuantity: number;
  buyValue: string;
  sellQuantity: number;
  sellValue: string;
  updatedAt: string;
}

export interface Holding {
  instrumentId: string;
  symbol: string;
  exchange: string;
  quantity: number;
  averagePrice: string;
  ltp: string | null;
  prevClose: string | null;
  investedValue: string;
  currentValue: string;
  pnl: string;
  pnlPct: string;
  dayChange: string;
}

export interface Funds {
  openingBalance: string;
  cashBalance: string;
  usedMargin: string;
  blockedForOrders: string;
  unrealizedPnl: string;
  realizedPnl: string;
  availableMargin: string;
  startingCapital: string | null;
  version: number;
  asOf: string;
}

export interface FundTxn {
  id: string;
  kind: "OPENING_CREDIT" | "REALIZED_PNL" | "RESET" | "ADJUSTMENT";
  amount: string;
  balanceAfter: string;
  note: string;
  tradeId: string | null;
  createdAt: string;
}

export interface Watchlist {
  id: string;
  slot: number;
  name: string;
  items: { instrumentId: string; symbol: string }[];
}

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface PriceAlert {
  id: string;
  instrumentId: string;
  symbol: string;
  condition: "ABOVE" | "BELOW";
  targetPrice: string;
  note: string | null;
  status: "ACTIVE" | "TRIGGERED" | "CANCELLED";
  triggeredAt: string | null;
  triggeredPrice: string | null;
  createdAt: string;
}

export interface Platform {
  marketStatus: "OPEN" | "CLOSED";
  announcement: string | null;
  startingCapital: string | null;
  dataSource: "SIMULATED";
  serverTime: string;
}

export interface SupportThread {
  id: string;
  userId: string;
  status: "OPEN" | "RESOLVED";
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupportMessage {
  id: string;
  threadId: string;
  senderUserId: string;
  senderRole: Role;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface TimedTrade {
  id: string;
  userId: string;
  instrumentId: string;
  symbol: string | null;
  instrumentName: string | null;
  displayDecimals: number;
  side: "BUY" | "SELL";
  stake: string;
  payoutBps: number;
  potentialProfit: string;
  durationSec: number;
  entryPrice: string;
  exitPrice: string | null;
  pnl: string;
  forcedOutcome: TradeOutcomeMode | null;
  status: "ACTIVE" | "WON" | "LOST" | "CANCELLED";
  openedAt: string;
  expiresAt: string;
  settledAt: string | null;
}

export interface GttOrder {
  id: string;
  instrumentId: string;
  symbol: string | null;
  side: Side;
  product: Product;
  quantity: number;
  triggerPrice: string;
  targetPrice: string | null;
  stopLossPrice: string | null;
  trailingSlStep: string | null;
  otoLimitPrice: string | null;
  status: "ACTIVE" | "TRIGGERED" | "CANCELLED";
  triggeredReason: string | null;
  createdAt: string;
  triggeredAt: string | null;
}

export interface OptionChainRow {
  strike: number;
  isAtm: boolean;
  callLtp: number;
  putLtp: number;
  callDelta: number;
  putDelta: number;
  callOi: number;
  putOi: number;
}

export interface StrategyLeg {
  optionType: "CE" | "PE";
  side: "BUY" | "SELL";
  strike: number;
  ltp: number;
  lots: number;
}

export interface OptionStrategyItem {
  id: string;
  instrumentId: string;
  underlyingSymbol: string;
  strategyName: string;
  outlook: string;
  riskLevel: string;
  lots: number;
  entrySpot: string;
  exitSpot: string | null;
  marginRequired: string;
  maxProfit: string;
  maxLoss: string;
  legs: StrategyLeg[];
  pnl: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
}

export type BankVerificationStatus = "PENDING" | "VERIFIED" | "REJECTED";

export interface BankAccount {
  id: string;
  userId: string;
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  status: BankVerificationStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminBankAccount extends BankAccount {
  user: {
    id: string;
    displayName: string;
    clientCode: string;
    phone: string | null;
    email: string | null;
    status: "ACTIVE" | "PENDING" | "SUSPENDED";
  };
}

export type WithdrawRequestStatus = "PENDING" | "PROCESSED" | "REJECTED";

export interface WithdrawRequest {
  id: string;
  userId: string;
  amount: string;
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  status: WithdrawRequestStatus;
  note: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminWithdrawRequest extends WithdrawRequest {
  user: {
    id: string;
    displayName: string;
    clientCode: string;
    phone: string | null;
    email: string | null;
    status: "ACTIVE" | "PENDING" | "SUSPENDED";
  };
}
