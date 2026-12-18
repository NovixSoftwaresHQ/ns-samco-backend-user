import type { InstrumentInfo } from "../market/engine.ts";
import { s } from "../lib/decimal.ts";

type DecLike = { toString(): string };

export interface OrderRow {
  id: string;
  orderNo: bigint;
  instrumentId: string;
  side: string;
  product: string;
  orderType: string;
  validity: string;
  quantity: number;
  filledQuantity: number;
  price: DecLike | null;
  triggerPrice: DecLike | null;
  averagePrice: DecLike | null;
  status: string;
  statusMessage: string | null;
  blockedMargin: DecLike;
  placedAt: Date;
  triggeredAt: Date | null;
  completedAt: Date | null;
  updatedAt: Date;
  version: number;
}

export function orderDto(o: OrderRow, inst: InstrumentInfo | undefined) {
  return {
    id: o.id,
    orderNo: o.orderNo.toString(),
    instrumentId: o.instrumentId,
    symbol: inst?.symbol ?? "",
    exchange: inst?.exchange ?? "",
    segment: inst?.segment ?? "",
    side: o.side,
    product: o.product,
    orderType: o.orderType,
    validity: o.validity,
    quantity: o.quantity,
    filledQuantity: o.filledQuantity,
    price: s(o.price),
    triggerPrice: s(o.triggerPrice),
    averagePrice: s(o.averagePrice),
    status: o.status,
    statusMessage: o.statusMessage,
    blockedMargin: s(o.blockedMargin, 2),
    placedAt: o.placedAt.toISOString(),
    triggeredAt: o.triggeredAt?.toISOString() ?? null,
    completedAt: o.completedAt?.toISOString() ?? null,
    updatedAt: o.updatedAt.toISOString(),
    version: o.version,
  };
}
export type OrderDto = ReturnType<typeof orderDto>;

export interface TradeRow {
  id: string;
  tradeNo: bigint;
  orderId: string;
  instrumentId: string;
  side: string;
  product: string;
  quantity: number;
  price: DecLike;
  value: DecLike;
  realizedPnl: DecLike;
  executedAt: Date;
}

export function tradeDto(t: TradeRow, inst: InstrumentInfo | undefined, orderNo?: bigint) {
  return {
    id: t.id,
    tradeNo: t.tradeNo.toString(),
    orderId: t.orderId,
    orderNo: orderNo?.toString() ?? null,
    instrumentId: t.instrumentId,
    symbol: inst?.symbol ?? "",
    exchange: inst?.exchange ?? "",
    side: t.side,
    product: t.product,
    quantity: t.quantity,
    price: s(t.price),
    value: s(t.value, 2),
    realizedPnl: s(t.realizedPnl, 2),
    executedAt: t.executedAt.toISOString(),
  };
}
