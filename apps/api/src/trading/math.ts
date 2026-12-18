import { dec, marginRound, money, priceRound, ZERO, type Dec, type DecimalLike } from "../lib/decimal.ts";
import type { OrderSide, ProductType } from "../generated/prisma/enums.ts";

/**
 * Pure position / margin arithmetic (no I/O). All values are decimals.
 *
 * Accounting model (documented in README):
 *  - A position's open quantity carries an average cost (weighted average of
 *    the fills that opened it).
 *  - Closing quantity realises (exit - average) * qty * multiplier (sign-aware),
 *    rounded half-up to 2 dp, and is posted to the virtual-funds ledger.
 *  - Margin is a share of contract value: MIS uses the intraday rate, NRML the
 *    carry rate, CNC (delivery) blocks 100% of value.
 */

export interface PositionState {
  netQuantity: number;
  averagePrice: Dec;
}

export interface FillResult {
  netQuantity: number;
  averagePrice: Dec;
  realizedPnl: Dec;
  closedQuantity: number;
}

export const signedQty = (side: OrderSide, quantity: number): number => (side === "BUY" ? quantity : -quantity);

export function applyFill(pos: PositionState, side: OrderSide, quantity: number, price: DecimalLike, multiplier: DecimalLike): FillResult {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("fill quantity must be a positive integer");
  const p = dec(price);
  const mult = dec(multiplier);
  const q = signedQty(side, quantity);
  const net = pos.netQuantity;

  if (net === 0 || Math.sign(net) === Math.sign(q)) {
    const newNet = net + q;
    const totalCost = pos.averagePrice.mul(Math.abs(net)).plus(p.mul(Math.abs(q)));
    return { netQuantity: newNet, averagePrice: priceRound(totalCost.div(Math.abs(newNet))), realizedPnl: ZERO, closedQuantity: 0 };
  }

  const closing = Math.min(Math.abs(q), Math.abs(net));
  const direction = Math.sign(net); // +1 closing a long, -1 closing a short
  const realized = money(p.minus(pos.averagePrice).mul(closing).mul(direction).mul(mult));
  const newNet = net + q;
  let averagePrice: Dec;
  if (newNet === 0) averagePrice = ZERO;
  else if (Math.sign(newNet) === Math.sign(net)) averagePrice = pos.averagePrice;
  else averagePrice = priceRound(p); // flipped: the remainder opens at the fill price
  return { netQuantity: newNet, averagePrice, realizedPnl: realized, closedQuantity: closing };
}

export interface MarginRates {
  marginIntradayBps: number;
  marginCarryBps: number;
}

export function marginBps(product: ProductType, rates: MarginRates): number {
  if (product === "CNC") return 10000;
  if (product === "MTF") return 2500; // 25% margin (75% funded delivery)
  if (product === "MIS") return rates.marginIntradayBps;
  return rates.marginCarryBps;
}

/** Margin held by an open position, valued at its average cost. */
export function positionMargin(netQuantity: number, averagePrice: DecimalLike, multiplier: DecimalLike, bps: number): Dec {
  if (netQuantity === 0) return ZERO;
  return marginRound(dec(averagePrice).mul(Math.abs(netQuantity)).mul(dec(multiplier)).mul(bps).div(10000));
}

/**
 * Additional margin an order needs given the existing position in the same product:
 * only the quantity that increases absolute exposure needs margin.
 * |pos + q| - |pos| also handles a flip correctly (freed margin offsets the new side).
 */
export function incrementalQuantity(currentNet: number, side: OrderSide, quantity: number): number {
  const after = currentNet + signedQty(side, quantity);
  return Math.max(0, Math.abs(after) - Math.abs(currentNet));
}

export function orderMargin(incrementalQty: number, referencePrice: DecimalLike, multiplier: DecimalLike, bps: number): Dec {
  if (incrementalQty <= 0) return ZERO;
  return marginRound(dec(referencePrice).mul(incrementalQty).mul(dec(multiplier)).mul(bps).div(10000));
}

export function unrealizedPnl(netQuantity: number, averagePrice: DecimalLike, ltp: DecimalLike, multiplier: DecimalLike): Dec {
  if (netQuantity === 0) return ZERO;
  return money(dec(ltp).minus(dec(averagePrice)).mul(netQuantity).mul(dec(multiplier)));
}

export interface FundsInput {
  cashBalance: DecimalLike;
  openingBalance: DecimalLike;
  positions: { netQuantity: number; averagePrice: DecimalLike; multiplier: DecimalLike; bps: number; ltp: DecimalLike | null }[];
  pendingOrderMargin: DecimalLike;
}

export interface Funds {
  openingBalance: Dec;
  cashBalance: Dec;
  usedMargin: Dec;
  blockedForOrders: Dec;
  unrealizedPnl: Dec;
  availableMargin: Dec;
  realizedPnl: Dec;
}

/**
 * available = cash - margin used by positions - margin blocked for pending orders
 *             + unrealised losses (unrealised profits are NOT spendable).
 */
export function computeFunds(input: FundsInput): Funds {
  let used = ZERO;
  let unrealized = ZERO;
  for (const p of input.positions) {
    used = used.plus(positionMargin(p.netQuantity, p.averagePrice, p.multiplier, p.bps));
    if (p.ltp !== null) unrealized = unrealized.plus(unrealizedPnl(p.netQuantity, p.averagePrice, p.ltp, p.multiplier));
  }
  const cash = dec(input.cashBalance);
  const blocked = dec(input.pendingOrderMargin);
  const lossOnly = unrealized.isNegative() ? unrealized : ZERO;
  return {
    openingBalance: dec(input.openingBalance),
    cashBalance: cash,
    usedMargin: used,
    blockedForOrders: blocked,
    unrealizedPnl: unrealized,
    availableMargin: money(cash.minus(used).minus(blocked).plus(lossOnly)),
    realizedPnl: money(cash.minus(dec(input.openingBalance))),
  };
}
