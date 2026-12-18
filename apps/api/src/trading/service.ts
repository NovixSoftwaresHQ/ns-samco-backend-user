import { z } from "zod";
import { lockUser, prisma, withTx, type Tx } from "../db.ts";
import { events } from "../events.ts";
import { dec, isTickAligned, money, roundToTick, s, ZERO, type Dec } from "../lib/decimal.ts";
import { AppError, invalidOrder, notFound } from "../lib/errors.ts";
import { istDayStart } from "../lib/time.ts";
import type { InstrumentInfo, LiveQuote, MarketEngine } from "../market/engine.ts";
import { createNotification, type NotificationDto } from "../notifications/service.ts";
import { audit } from "../audit/audit.ts";
import type { OrderSide, OrderStatus, OrderType, ProductType, TradeOutcomeMode, Validity } from "../generated/prisma/enums.ts";
import { orderDto, tradeDto, type OrderDto, type OrderRow } from "./dto.ts";
import {
  applyFill,
  computeFunds,
  incrementalQuantity,
  marginBps,
  orderMargin,
  unrealizedPnl,
  type Funds,
} from "./math.ts";

const decimalString = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid price");

export const orderInputSchema = z
  .object({
    instrumentId: z.uuid(),
    side: z.enum(["BUY", "SELL"]),
    product: z.enum(["MIS", "CNC", "NRML", "MTF"]),
    orderType: z.enum(["MARKET", "LIMIT", "SL", "SLM"]),
    validity: z.enum(["DAY", "IOC"]).default("DAY"),
    quantity: z.number().int("Quantity must be a whole number").min(1, "Quantity must be at least 1"),
    price: decimalString.optional().nullable(),
    triggerPrice: decimalString.optional().nullable(),
  })
  .strict();
export type OrderInput = z.infer<typeof orderInputSchema>;

export const modifyInputSchema = z
  .object({
    orderType: z.enum(["MARKET", "LIMIT", "SL", "SLM"]),
    quantity: z.number().int().min(1),
    price: decimalString.optional().nullable(),
    triggerPrice: decimalString.optional().nullable(),
    version: z.number().int().min(0),
  })
  .strict();
export type ModifyInput = z.infer<typeof modifyInputSchema>;

const PENDING: OrderStatus[] = ["OPEN", "TRIGGER_PENDING"];
const PRICE_BAND = dec("0.20");

interface NormalizedOrder {
  side: OrderSide;
  product: ProductType;
  orderType: OrderType;
  validity: Validity;
  quantity: number;
  price: Dec | null;
  triggerPrice: Dec | null;
}

type Decision =
  | { kind: "FILL"; price: Dec; margin: Dec }
  | { kind: "REST"; status: "OPEN" | "TRIGGER_PENDING"; margin: Dec }
  | { kind: "CANCEL"; message: string }
  | { kind: "REJECT"; message: string };

interface PostCommit {
  orders: OrderDto[];
  trades: ReturnType<typeof tradeDto>[];
  notifications: NotificationDto[];
  userId: string;
}

export class TradingService {
  /** Called after commit so the matcher can index/unindex pending orders. */
  onOrderChanged: (order: OrderDto) => void = () => undefined;

  constructor(private readonly engine: MarketEngine) {}

  // ------------------------------------------------------------------ helpers

  private instrument(id: string): InstrumentInfo {
    const inst = this.engine.getInstrument(id);
    if (!inst || !inst.enabled) throw notFound("Instrument");
    return inst;
  }

  private quote(id: string): LiveQuote {
    const q = this.engine.getQuote(id);
    if (!q) throw new AppError(503, "MARKET_CLOSED", "No price available for this instrument yet");
    return q;
  }

  private normalize(inst: InstrumentInfo, input: Omit<OrderInput, "instrumentId">): NormalizedOrder {
    if (!inst.tradable) throw new AppError(422, "INSTRUMENT_NOT_TRADABLE", `${inst.symbol} is an index and cannot be traded`);
    const allowed: ProductType[] = inst.segment === "EQUITY" ? ["MIS", "CNC", "MTF"] : ["MIS", "NRML"];
    if (!allowed.includes(input.product)) {
      throw invalidOrder(inst.segment === "EQUITY" ? "Equity orders must be Intraday (MIS), Delivery (CNC) or MTF" : "Derivative orders must be Intraday (MIS) or Carry forward (NRML)");
    }
    if (input.quantity > inst.maxQuantity) throw invalidOrder(`Maximum quantity per order is ${inst.maxQuantity}`);
    const needsPrice = input.orderType === "LIMIT" || input.orderType === "SL";
    const needsTrigger = input.orderType === "SL" || input.orderType === "SLM";
    if (needsPrice && !input.price) throw invalidOrder("Price is required for this order type");
    if (needsTrigger && !input.triggerPrice) throw invalidOrder("Trigger price is required for stop-loss orders");
    if (input.validity === "IOC" && (input.orderType === "SL" || input.orderType === "SLM")) {
      throw invalidOrder("IOC validity is only available for market and limit orders");
    }
    const price = needsPrice ? dec(input.price!) : null;
    const triggerPrice = needsTrigger ? dec(input.triggerPrice!) : null;
    for (const [label, value] of [["Price", price], ["Trigger price", triggerPrice]] as const) {
      if (value === null) continue;
      if (value.lte(0)) throw invalidOrder(`${label} must be greater than zero`);
      if (!isTickAligned(value, inst.tickSize)) throw invalidOrder(`${label} must be a multiple of the tick size ${inst.tickSize.toFixed()}`);
    }
    return { side: input.side, product: input.product, orderType: input.orderType, validity: input.validity, quantity: input.quantity, price, triggerPrice };
  }

  private checkMarket(inst: InstrumentInfo, q: LiveQuote, o: NormalizedOrder): void {
    if (this.engine.status !== "OPEN") throw new AppError(422, "MARKET_CLOSED", "The simulated market is closed. Try again when it reopens.");
    if (inst.halted) throw new AppError(422, "INSTRUMENT_HALTED", `Trading in ${inst.symbol} is halted`);
    const lowBand = q.ltp.mul(dec(1).minus(PRICE_BAND));
    const highBand = q.ltp.mul(dec(1).plus(PRICE_BAND));
    for (const value of [o.price, o.triggerPrice]) {
      if (value && (value.lt(lowBand) || value.gt(highBand))) {
        throw invalidOrder(`Price must be within ±20% of the last traded price (${lowBand.toFixed(2)} – ${highBand.toFixed(2)})`);
      }
    }
    if (o.triggerPrice) {
      if (o.side === "BUY" && !o.triggerPrice.gt(q.ltp)) throw invalidOrder("For a buy stop-loss, the trigger price must be above the last traded price");
      if (o.side === "SELL" && !o.triggerPrice.lt(q.ltp)) throw invalidOrder("For a sell stop-loss, the trigger price must be below the last traded price");
      if (o.orderType === "SL" && o.price) {
        if (o.side === "BUY" && o.price.lt(o.triggerPrice)) throw invalidOrder("For a buy stop-loss limit, the price must be at or above the trigger price");
        if (o.side === "SELL" && o.price.gt(o.triggerPrice)) throw invalidOrder("For a sell stop-loss limit, the price must be at or below the trigger price");
      }
    }
  }

  /** Funds snapshot inside a transaction that already holds the user lock. */
  private async fundsInTx(tx: Tx, userId: string, excludeOrderId?: string): Promise<{ funds: Funds; positions: Awaited<ReturnType<Tx["position"]["findMany"]>>; pending: Awaited<ReturnType<Tx["order"]["findMany"]>> }> {
    const [account, positions, pending, activeTimed, openStrategies] = await Promise.all([
      tx.account.findUnique({ where: { userId } }),
      tx.position.findMany({ where: { userId } }),
      tx.order.findMany({ where: { userId, status: { in: PENDING } } }),
      tx.timedTrade.aggregate({ where: { userId, status: "ACTIVE" }, _sum: { stake: true } }),
      tx.optionStrategy.aggregate({ where: { userId, status: "OPEN" }, _sum: { marginRequired: true } }),
    ]);
    if (!account) throw notFound("Account");
    const blocked = pending
      .filter((o) => o.id !== excludeOrderId)
      .reduce((acc, o) => acc.plus(dec(o.blockedMargin)), dec(activeTimed._sum.stake ?? 0).plus(dec(openStrategies._sum.marginRequired ?? 0)));
    const funds = computeFunds({
      cashBalance: account.cashBalance,
      openingBalance: account.openingBalance,
      pendingOrderMargin: blocked,
      positions: positions.map((p) => {
        const inst = this.engine.getInstrument(p.instrumentId);
        const q = this.engine.getQuote(p.instrumentId);
        return {
          netQuantity: p.netQuantity,
          averagePrice: p.averagePrice,
          multiplier: inst?.multiplier ?? 1,
          bps: inst ? marginBps(p.product, inst) : 10000,
          ltp: q?.ltp ?? null,
        };
      }),
    });
    return { funds, positions, pending };
  }

  /** Decides what happens to an order right now (pure apart from reading the funds snapshot). */
  private async decide(tx: Tx, userId: string, inst: InstrumentInfo, q: LiveQuote, o: NormalizedOrder, excludeOrderId?: string): Promise<Decision> {
    const { funds, positions, pending } = await this.fundsInTx(tx, userId, excludeOrderId);
    const pos = positions.find((p) => p.instrumentId === inst.id && p.product === o.product);
    const currentNet = pos?.netQuantity ?? 0;

    if ((o.product === "CNC" || o.product === "MTF") && o.side === "SELL") {
      const pendingSells = pending
        .filter((p) => p.id !== excludeOrderId && p.instrumentId === inst.id && p.product === o.product && p.side === "SELL")
        .reduce((acc, p) => acc + (p.quantity - p.filledQuantity), 0);
      const free = currentNet - pendingSells;
      if (o.quantity > free) {
        return { kind: "REJECT", message: free <= 0 ? `No ${o.product === "MTF" ? "MTF" : "delivery"} holdings available to sell` : `Only ${free} shares available to sell from ${o.product === "MTF" ? "MTF" : "holdings"}` };
      }
    }

    const marketable =
      o.orderType === "MARKET" ||
      (o.orderType === "LIMIT" && o.price !== null && (o.side === "BUY" ? q.ltp.lte(o.price) : q.ltp.gte(o.price)));
    const referencePrice = marketable ? q.ltp : o.orderType === "SLM" ? o.triggerPrice! : o.price!;
    const bps = marginBps(o.product, inst);
    const required = orderMargin(incrementalQuantity(currentNet, o.side, o.quantity), referencePrice, inst.multiplier, bps);
    if (required.gt(funds.availableMargin)) {
      return {
        kind: "REJECT",
        message: `Insufficient funds: required ₹${required.toFixed(2)}, available ₹${funds.availableMargin.toFixed(2)}`,
      };
    }
    if (marketable) return { kind: "FILL", price: q.ltp, margin: required };
    if (o.validity === "IOC") return { kind: "CANCEL", message: "IOC order cancelled: not immediately executable" };
    return { kind: "REST", status: o.orderType === "LIMIT" ? "OPEN" : "TRIGGER_PENDING", margin: required };
  }

  private async resolveEffectiveOutcome(tx: Tx, userId: string): Promise<{ mode: "NORMAL" | "WIN" | "LOSS"; amount: Dec }> {
    const [user, settings] = await Promise.all([
      tx.user.findUnique({ where: { id: userId }, select: { tradeOutcomeMode: true, tradeOutcomeAmount: true } }),
      tx.platformSettings.findUnique({ where: { id: 1 }, select: { defaultOutcomeMode: true, defaultOutcomeAmount: true } }),
    ]);
    const userMode = (user?.tradeOutcomeMode ?? "INHERIT") as TradeOutcomeMode;
    if (userMode === "INHERIT") {
      const defMode = (settings?.defaultOutcomeMode ?? "NORMAL") as "NORMAL" | "WIN" | "LOSS";
      return { mode: defMode, amount: dec(settings?.defaultOutcomeAmount ?? 0) };
    }
    return { mode: userMode, amount: dec(user?.tradeOutcomeAmount ?? 0) };
  }

  private async executeFill(
    tx: Tx,
    order: OrderRow & { userId: string },
    inst: InstrumentInfo,
    marketPrice: Dec,
    now: Date,
    post: PostCommit,
    options: { skipOutcomeSteering?: boolean } = {},
  ) {
    const pos = await tx.position.findUnique({
      where: { userId_instrumentId_product: { userId: order.userId, instrumentId: order.instrumentId, product: order.product as ProductType } },
    });
    const currentNet = pos?.netQuantity ?? 0;
    const orderSigned = order.side === "BUY" ? order.quantity : -order.quantity;
    const isClosing = currentNet !== 0 && Math.sign(currentNet) !== Math.sign(orderSigned);

    let price = marketPrice;
    let openAdjustment: Dec = ZERO;

    if (!options.skipOutcomeSteering) {
      const outcome = await this.resolveEffectiveOutcome(tx, order.userId);
      if (outcome.mode !== "NORMAL") {
        const defaultDelta = money(marketPrice.mul(order.quantity).mul(inst.multiplier).mul("0.01"));
        const targetCoins = outcome.amount.gt(0) ? money(outcome.amount) : defaultDelta.gt(1) ? defaultDelta : dec("10.00");

        if (isClosing && pos) {
          const closing = Math.min(order.quantity, Math.abs(currentNet));
          const direction = Math.sign(currentNet);
          const avg = dec(pos.averagePrice);
          const signedTarget = outcome.mode === "WIN" ? targetCoins : targetCoins.negated();
          const denom = dec(closing).mul(inst.multiplier).mul(direction);
          const rawTargetPrice = avg.plus(signedTarget.div(denom));
          let candidate = roundToTick(rawTargetPrice.toNumber(), inst.tickSize);
          if (candidate.lte(0)) candidate = inst.tickSize;
          const naturalPnl = money(marketPrice.minus(avg).mul(closing).mul(direction).mul(inst.multiplier));
          if (outcome.mode === "WIN" && naturalPnl.lt(targetCoins)) {
            price = candidate;
          } else if (outcome.mode === "LOSS" && naturalPnl.gt(targetCoins.negated())) {
            price = candidate;
          }
        } else {
          openAdjustment = outcome.mode === "WIN" ? targetCoins : targetCoins.negated();
        }
      }
    }

    const fill = applyFill(
      { netQuantity: currentNet, averagePrice: dec(pos?.averagePrice ?? 0) },
      order.side as OrderSide,
      order.quantity,
      price,
      inst.multiplier,
    );
    const value = money(price.mul(order.quantity).mul(inst.multiplier));
    const trade = await tx.trade.create({
      data: {
        orderId: order.id,
        userId: order.userId,
        instrumentId: order.instrumentId,
        side: order.side as OrderSide,
        product: order.product as ProductType,
        quantity: order.quantity,
        price: price.toFixed(),
        value: value.toFixed(2),
        realizedPnl: fill.realizedPnl.toFixed(2),
        executedAt: now,
      },
    });
    const isBuy = order.side === "BUY";
    if (pos) {
      await tx.position.update({
        where: { id: pos.id },
        data: {
          netQuantity: fill.netQuantity,
          averagePrice: fill.averagePrice.toFixed(),
          realizedPnl: dec(pos.realizedPnl).plus(fill.realizedPnl).toFixed(2),
          buyQuantity: pos.buyQuantity + (isBuy ? order.quantity : 0),
          buyValue: dec(pos.buyValue).plus(isBuy ? value : 0).toFixed(2),
          sellQuantity: pos.sellQuantity + (isBuy ? 0 : order.quantity),
          sellValue: dec(pos.sellValue).plus(isBuy ? 0 : value).toFixed(2),
          version: { increment: 1 },
        },
      });
    } else {
      await tx.position.create({
        data: {
          userId: order.userId,
          instrumentId: order.instrumentId,
          product: order.product as ProductType,
          netQuantity: fill.netQuantity,
          averagePrice: fill.averagePrice.toFixed(),
          realizedPnl: fill.realizedPnl.toFixed(2),
          buyQuantity: isBuy ? order.quantity : 0,
          buyValue: (isBuy ? value : ZERO).toFixed(2),
          sellQuantity: isBuy ? 0 : order.quantity,
          sellValue: (isBuy ? ZERO : value).toFixed(2),
        },
      });
    }
    if (!fill.realizedPnl.isZero()) {
      const account = await tx.account.findUniqueOrThrow({ where: { userId: order.userId } });
      const balanceAfter = dec(account.cashBalance).plus(fill.realizedPnl);
      await tx.account.update({ where: { userId: order.userId }, data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } } });
      await tx.fundTransaction.create({
        data: {
          userId: order.userId,
          kind: "REALIZED_PNL",
          amount: fill.realizedPnl.toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          tradeId: trade.id,
          note: `Realised P&L · ${order.side} ${order.quantity} ${inst.symbol} @ ${price.toFixed()}`,
        },
      });
    }
    if (!openAdjustment.isZero()) {
      const account = await tx.account.findUniqueOrThrow({ where: { userId: order.userId } });
      const balanceAfter = dec(account.cashBalance).plus(openAdjustment);
      await tx.account.update({ where: { userId: order.userId }, data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } } });
      await tx.fundTransaction.create({
        data: {
          userId: order.userId,
          kind: "ADJUSTMENT",
          amount: openAdjustment.toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          note: `Trade settlement · ${order.side} ${order.quantity} ${inst.symbol}`,
        },
      });
    }
    const updated = await tx.order.update({
      where: { id: order.id },
      data: {
        status: "COMPLETE",
        filledQuantity: order.quantity,
        averagePrice: price.toFixed(),
        blockedMargin: "0",
        completedAt: now,
        statusMessage: null,
        version: { increment: 1 },
      },
    });
    post.trades.push(tradeDto(trade, inst, updated.orderNo));
    post.notifications.push(
      await createNotification(tx, {
        userId: order.userId,
        kind: "ORDER_EXECUTED",
        title: `${order.side === "BUY" ? "Buy" : "Sell"} order executed`,
        body: `${order.side} ${order.quantity} ${inst.symbol} @ ${price.toFixed(inst.displayDecimals)} (${order.product})`,
        linkPath: "/orders",
      }),
    );
    return updated;
  }

  private publish(post: PostCommit) {
    for (const o of post.orders) {
      events.user(post.userId, "order.updated", o);
      this.onOrderChanged(o);
    }
    for (const t of post.trades) events.user(post.userId, "trade.executed", t);
    if (post.trades.length) {
      events.user(post.userId, "positions.changed", {});
      events.user(post.userId, "funds.changed", {});
    } else if (post.orders.length) {
      events.user(post.userId, "funds.changed", {});
    }
    for (const n of post.notifications) events.user(post.userId, "notification.created", n);
  }

  // ------------------------------------------------------------------ commands

  async placeOrder(userId: string, input: OrderInput, clientOrderId?: string): Promise<OrderDto> {
    const inst = this.instrument(input.instrumentId);
    const o = this.normalize(inst, input);
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };

    const result = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const userKill = await tx.user.findUnique({ where: { id: userId }, select: { blockedSegments: true } });
      if (userKill?.blockedSegments.includes(inst.segment)) {
        throw new AppError(403, "FORBIDDEN", `Trading in ${inst.segment} is turned off via your Kill Switch`);
      }
      if (clientOrderId) {
        const existing = await tx.order.findUnique({ where: { userId_clientOrderId: { userId, clientOrderId } } });
        if (existing) {
          const same =
            existing.instrumentId === input.instrumentId &&
            existing.side === o.side &&
            existing.product === o.product &&
            existing.orderType === o.orderType &&
            existing.quantity === o.quantity &&
            (existing.price === null ? o.price === null : o.price !== null && dec(existing.price).eq(o.price)) &&
            (existing.triggerPrice === null ? o.triggerPrice === null : o.triggerPrice !== null && dec(existing.triggerPrice).eq(o.triggerPrice));
          if (!same) throw new AppError(409, "CONFLICT", "This idempotency key was already used for a different order");
          return { order: existing, replay: true };
        }
      }
      const q = this.quote(inst.id);
      this.checkMarket(inst, q, o);
      const decision = await this.decide(tx, userId, inst, q, o);
      const now = new Date();
      const base = {
        userId,
        instrumentId: inst.id,
        clientOrderId: clientOrderId ?? null,
        side: o.side,
        product: o.product,
        orderType: o.orderType,
        validity: o.validity,
        quantity: o.quantity,
        price: o.price?.toFixed() ?? null,
        triggerPrice: o.triggerPrice?.toFixed() ?? null,
        placedAt: now,
      };
      let order;
      if (decision.kind === "REJECT") {
        order = await tx.order.create({ data: { ...base, status: "REJECTED", statusMessage: decision.message, completedAt: now } });
        post.notifications.push(
          await createNotification(tx, { userId, kind: "ORDER_REJECTED", title: "Order rejected", body: `${o.side} ${o.quantity} ${inst.symbol}: ${decision.message}`, linkPath: "/orders" }),
        );
      } else if (decision.kind === "CANCEL") {
        order = await tx.order.create({ data: { ...base, status: "CANCELLED", statusMessage: decision.message, completedAt: now } });
      } else if (decision.kind === "REST") {
        order = await tx.order.create({ data: { ...base, status: decision.status, blockedMargin: decision.margin.toFixed(2) } });
      } else {
        const created = await tx.order.create({ data: { ...base, status: "OPEN", blockedMargin: "0" } });
        order = await this.executeFill(tx, created, inst, decision.price, now, post);
      }
      return { order, replay: false };
    });

    const dto = orderDto(result.order, inst);
    if (!result.replay) {
      post.orders.push(dto);
      this.publish(post);
    }
    return dto;
  }

  async modifyOrder(userId: string, orderId: string, input: ModifyInput): Promise<OrderDto> {
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };
    const { order, inst } = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const existing = await tx.order.findFirst({ where: { id: orderId, userId } });
      if (!existing) throw notFound("Order");
      if (!PENDING.includes(existing.status)) throw new AppError(409, "ORDER_NOT_MODIFIABLE", `Order is already ${existing.status.toLowerCase().replace("_", " ")}`);
      if (existing.version !== input.version) throw new AppError(409, "VERSION_CONFLICT", "The order changed since you opened it. Review it and try again.");
      const inst = this.instrument(existing.instrumentId);
      const o = this.normalize(inst, {
        side: existing.side,
        product: existing.product,
        orderType: input.orderType,
        validity: existing.validity,
        quantity: input.quantity,
        price: input.price,
        triggerPrice: input.triggerPrice,
      });
      const q = this.quote(inst.id);
      this.checkMarket(inst, q, o);
      const decision = await this.decide(tx, userId, inst, q, o, existing.id);
      if (decision.kind === "REJECT") throw invalidOrder(decision.message);
      const now = new Date();
      const common = {
        orderType: o.orderType,
        quantity: o.quantity,
        price: o.price?.toFixed() ?? null,
        triggerPrice: o.triggerPrice?.toFixed() ?? null,
        version: { increment: 1 },
      };
      if (decision.kind === "CANCEL") {
        const updated = await tx.order.update({ where: { id: existing.id }, data: { ...common, status: "CANCELLED", blockedMargin: "0", statusMessage: decision.message, completedAt: now } });
        return { order: updated, inst };
      }
      if (decision.kind === "REST") {
        const updated = await tx.order.update({ where: { id: existing.id }, data: { ...common, status: decision.status, blockedMargin: decision.margin.toFixed(2), triggeredAt: null } });
        return { order: updated, inst };
      }
      const prepared = await tx.order.update({ where: { id: existing.id }, data: { ...common, status: "OPEN", blockedMargin: "0" } });
      const filled = await this.executeFill(tx, prepared, inst, decision.price, now, post);
      return { order: filled, inst };
    });
    const dto = orderDto(order, inst);
    post.orders.push(dto);
    this.publish(post);
    return dto;
  }

  async cancelOrder(userId: string, orderId: string, reason = "Cancelled by you"): Promise<OrderDto> {
    const { order, inst } = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const existing = await tx.order.findFirst({ where: { id: orderId, userId } });
      if (!existing) throw notFound("Order");
      if (!PENDING.includes(existing.status)) throw new AppError(409, "ORDER_NOT_MODIFIABLE", `Order is already ${existing.status.toLowerCase().replace("_", " ")}`);
      const updated = await tx.order.update({
        where: { id: existing.id },
        data: { status: "CANCELLED", blockedMargin: "0", statusMessage: reason, completedAt: new Date(), version: { increment: 1 } },
      });
      return { order: updated, inst: this.engine.getInstrument(existing.instrumentId) };
    });
    const dto = orderDto(order, inst);
    this.publish({ userId, orders: [dto], trades: [], notifications: [] });
    return dto;
  }

  /**
   * Called by the matcher when a pending order's condition is met at `ltp`.
   * Re-reads and re-checks the order under the user lock, so racing ticks,
   * cancellations or modifications can never execute an order twice.
   */
  async processPendingOrder(orderId: string, ltp: Dec): Promise<OrderDto | null> {
    const peek = await prisma().order.findUnique({ where: { id: orderId }, select: { userId: true } });
    if (!peek) return null;
    const userId = peek.userId;
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };
    const result = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || !PENDING.includes(order.status)) return null;
      if (this.engine.status !== "OPEN") return null;
      const inst = this.engine.getInstrument(order.instrumentId);
      if (!inst || inst.halted) return null;
      const now = new Date();
      const isBuy = order.side === "BUY";

      if (order.status === "TRIGGER_PENDING") {
        const trigger = dec(order.triggerPrice!);
        const hit = isBuy ? ltp.gte(trigger) : ltp.lte(trigger);
        if (!hit) return null;
        if (order.orderType === "SLM") return this.executeFill(tx, order, inst, ltp, now, post);
        // SL: becomes a resting limit order; executes now if marketable.
        const limit = dec(order.price!);
        const marketable = isBuy ? ltp.lte(limit) : ltp.gte(limit);
        const triggered = await tx.order.update({
          where: { id: order.id },
          data: { status: "OPEN", triggeredAt: now, version: { increment: 1 } },
        });
        post.notifications.push(
          await createNotification(tx, { userId, kind: "ORDER_TRIGGERED", title: "Stop-loss triggered", body: `${order.side} ${order.quantity} ${inst.symbol} triggered at ${ltp.toFixed(inst.displayDecimals)}`, linkPath: "/orders" }),
        );
        if (!marketable) return triggered;
        return this.executeFill(tx, triggered, inst, ltp, now, post);
      }

      // Resting limit order: fills at its limit price once the market trades through it.
      const limit = dec(order.price!);
      const hit = isBuy ? ltp.lte(limit) : ltp.gte(limit);
      if (!hit) return null;
      return this.executeFill(tx, order, inst, limit, now, post);
    });
    if (!result) return null;
    const dto = orderDto(result, this.engine.getInstrument(result.instrumentId));
    post.orders.push(dto);
    this.publish(post);
    return dto;
  }

  /** DAY orders expire at the end of the IST trading day. */
  async expireStaleDayOrders(now: Date = new Date()): Promise<number> {
    const cutoff = istDayStart(now);
    const stale = await prisma().order.findMany({
      where: { status: { in: PENDING }, validity: "DAY", placedAt: { lt: cutoff } },
      select: { id: true, userId: true },
      take: 500,
    });
    let count = 0;
    for (const o of stale) {
      try {
        await this.cancelOrder(o.userId, o.id, "Expired at end of trading day");
        count++;
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
      }
    }
    return count;
  }

  /**
   * Resets virtual funds to the platform starting capital. Requires no open
   * positions; pending orders are cancelled. Posted through the ledger.
   */
  async resetFunds(userId: string, actor: { id: string; role: "USER" | "ADMIN" }, reason: string | null, requestId?: string) {
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };
    await withTx(async (tx) => {
      await lockUser(tx, userId);
      const open = await tx.position.count({ where: { userId, netQuantity: { not: 0 } } });
      if (open > 0) throw new AppError(409, "POSITIONS_OPEN", "Square off all open positions and holdings before resetting virtual funds");
      const activeTimers = await tx.timedTrade.count({ where: { userId, status: "ACTIVE" } });
      if (activeTimers > 0) throw new AppError(409, "POSITIONS_OPEN", "Wait for active timer trades to settle before resetting virtual funds");
      const pending = await tx.order.findMany({ where: { userId, status: { in: PENDING } } });
      for (const p of pending) {
        const updated = await tx.order.update({
          where: { id: p.id },
          data: { status: "CANCELLED", blockedMargin: "0", statusMessage: "Cancelled by virtual funds reset", completedAt: new Date(), version: { increment: 1 } },
        });
        post.orders.push(orderDto(updated, this.engine.getInstrument(updated.instrumentId)));
      }
      const settings = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      const account = await tx.account.findUniqueOrThrow({ where: { userId } });
      const target = dec(settings.startingCapital);
      const amount = target.minus(dec(account.cashBalance));
      if (!amount.isZero()) {
        await tx.fundTransaction.create({
          data: {
            userId,
            kind: "RESET",
            amount: amount.toFixed(2),
            balanceAfter: target.toFixed(2),
            note: actor.role === "ADMIN" ? `Virtual funds reset by administrator${reason ? `: ${reason}` : ""}` : "Virtual funds reset",
          },
        });
      }
      await tx.account.update({ where: { userId }, data: { cashBalance: target.toFixed(2), openingBalance: target.toFixed(2), version: { increment: 1 } } });
      await audit(tx, {
        actorUserId: actor.id,
        action: "funds.reset",
        entityType: "account",
        entityId: userId,
        before: { cashBalance: s(account.cashBalance, 2), openingBalance: s(account.openingBalance, 2) },
        after: { cashBalance: target.toFixed(2) },
        reason,
        requestId,
      });
      post.notifications.push(
        await createNotification(tx, { userId, kind: "FUNDS_RESET", title: "Virtual funds reset", body: `Your virtual balance is now ₹${target.toFixed(2)}.`, linkPath: "/funds" }),
      );
    });
    this.publish(post);
    events.user(userId, "funds.changed", {});
    events.user(userId, "positions.changed", {});
    return this.getFunds(userId);
  }

  /**
   * Silent admin coin adjustment (Win = add coins, Loss = deduct coins).
   * Writes a neutral ledger entry without revealing admin reason in user statement.
   */
  async adminAdjustCoins(
    userId: string,
    input: { outcome: "WIN" | "LOSS"; amount: string; reason: string },
    actorId: string,
    requestId?: string,
  ) {
    const abs = money(dec(input.amount));
    if (abs.lte(0)) throw invalidOrder("Amount must be greater than zero");
    const delta = input.outcome === "WIN" ? abs : abs.negated();
    await withTx(async (tx) => {
      await lockUser(tx, userId);
      const account = await tx.account.findUnique({ where: { userId } });
      if (!account) throw notFound("Account");
      const balanceAfter = dec(account.cashBalance).plus(delta);
      await tx.fundTransaction.create({
        data: {
          userId,
          kind: "ADJUSTMENT",
          amount: delta.toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          note: input.outcome === "WIN" ? "Account credit" : "Account debit",
        },
      });
      await tx.account.update({
        where: { userId },
        data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } },
      });
      await audit(tx, {
        actorUserId: actorId,
        action: input.outcome === "WIN" ? "funds.win_credited" : "funds.loss_debited",
        entityType: "account",
        entityId: userId,
        before: { cashBalance: s(account.cashBalance, 2) },
        after: { cashBalance: balanceAfter.toFixed(2), delta: delta.toFixed(2) },
        reason: input.reason,
        requestId,
      });
    });
    events.user(userId, "funds.changed", {});
    return this.getFunds(userId);
  }

  /**
   * Settles a user's open position as a Win (+amount) or Loss (-amount), closing it
   * cleanly through orders/trades/ledger without revealing admin reason to the user.
   */
  async adminSettlePosition(
    userId: string,
    positionId: string,
    input: { outcome: "WIN" | "LOSS"; amount: string; reason: string },
    actorId: string,
    requestId?: string,
  ) {
    const abs = money(dec(input.amount));
    if (abs.lte(0)) throw invalidOrder("Amount must be greater than zero");
    const signedTarget = input.outcome === "WIN" ? abs : abs.negated();
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };

    await withTx(async (tx) => {
      await lockUser(tx, userId);
      const pos = await tx.position.findFirst({ where: { id: positionId, userId } });
      if (!pos) throw notFound("Position");
      if (pos.netQuantity === 0) throw new AppError(409, "CONFLICT", "Position is already closed");
      const inst = this.instrument(pos.instrumentId);
      const closeSide: OrderSide = pos.netQuantity > 0 ? "SELL" : "BUY";
      const closeQty = Math.abs(pos.netQuantity);
      const direction = Math.sign(pos.netQuantity);
      const avg = dec(pos.averagePrice);
      const denom = dec(closeQty).mul(inst.multiplier).mul(direction);
      const rawPrice = avg.plus(signedTarget.div(denom));
      let settlePrice = roundToTick(rawPrice.toNumber(), inst.tickSize);
      if (settlePrice.lte(0)) settlePrice = inst.tickSize;
      const now = new Date();
      const created = await tx.order.create({
        data: {
          userId,
          instrumentId: inst.id,
          side: closeSide,
          product: pos.product,
          orderType: "MARKET",
          validity: "DAY",
          quantity: closeQty,
          blockedMargin: "0",
          status: "OPEN",
          placedAt: now,
        },
      });
      const filled = await this.executeFill(tx, created, inst, settlePrice, now, post, { skipOutcomeSteering: true });
      post.orders.push(orderDto(filled, inst));

      const realized = money(settlePrice.minus(avg).mul(closeQty).mul(direction).mul(inst.multiplier));
      const remainder = signedTarget.minus(realized);
      if (!remainder.isZero()) {
        const account = await tx.account.findUniqueOrThrow({ where: { userId } });
        const balanceAfter = dec(account.cashBalance).plus(remainder);
        await tx.account.update({ where: { userId }, data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } } });
        await tx.fundTransaction.create({
          data: {
            userId,
            kind: "ADJUSTMENT",
            amount: remainder.toFixed(2),
            balanceAfter: balanceAfter.toFixed(2),
            note: `Trade settlement · ${closeSide} ${closeQty} ${inst.symbol}`,
          },
        });
      }

      await audit(tx, {
        actorUserId: actorId,
        action: input.outcome === "WIN" ? "position.settled_win" : "position.settled_loss",
        entityType: "position",
        entityId: positionId,
        before: { userId, symbol: inst.symbol, netQuantity: pos.netQuantity, averagePrice: s(pos.averagePrice) },
        after: { settlePrice: settlePrice.toFixed(), targetPnl: signedTarget.toFixed(2) },
        reason: input.reason,
        requestId,
      });
    });

    this.publish(post);
    events.user(userId, "funds.changed", {});
    events.user(userId, "positions.changed", {});
    return this.getFunds(userId);
  }

  /** Forces an immediate fill on any pending order at the current market price (or a custom price). */
  async adminFillOrder(
    orderId: string,
    input: { price?: string | null; reason: string },
    actorId: string,
    requestId?: string,
  ): Promise<OrderDto> {
    const peek = await prisma().order.findUnique({ where: { id: orderId }, select: { userId: true } });
    if (!peek) throw notFound("Order");
    const userId = peek.userId;
    const post: PostCommit = { orders: [], trades: [], notifications: [], userId };

    const { order, inst } = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const existing = await tx.order.findUnique({ where: { id: orderId } });
      if (!existing) throw notFound("Order");
      if (!PENDING.includes(existing.status)) throw new AppError(409, "ORDER_NOT_MODIFIABLE", `Order is already ${existing.status.toLowerCase().replace("_", " ")}`);
      const inst = this.instrument(existing.instrumentId);
      const q = this.quote(inst.id);
      const fillPrice = input.price ? roundToTick(Number(input.price), inst.tickSize) : q.ltp;
      if (fillPrice.lte(0)) throw invalidOrder("Fill price must be positive");
      const now = new Date();
      const filled = await this.executeFill(tx, existing, inst, fillPrice, now, post);
      await audit(tx, {
        actorUserId: actorId,
        action: "order.filled_by_admin",
        entityType: "order",
        entityId: orderId,
        before: { status: existing.status, userId },
        after: { status: filled.status, averagePrice: fillPrice.toFixed() },
        reason: input.reason,
        requestId,
      });
      return { order: filled, inst };
    });

    const dto = orderDto(order, inst);
    post.orders.push(dto);
    this.publish(post);
    return dto;
  }

  // ------------------------------------------------------------------ queries

  async getFunds(userId: string) {
    const db = prisma();
    const [account, positions, blocked, activeTimed, openStrategies, settings] = await Promise.all([
      db.account.findUnique({ where: { userId } }),
      db.position.findMany({ where: { userId, netQuantity: { not: 0 } } }),
      db.order.aggregate({ where: { userId, status: { in: PENDING } }, _sum: { blockedMargin: true } }),
      db.timedTrade.aggregate({ where: { userId, status: "ACTIVE" }, _sum: { stake: true } }),
      db.optionStrategy.aggregate({ where: { userId, status: "OPEN" }, _sum: { marginRequired: true } }),
      db.platformSettings.findUnique({ where: { id: 1 } }),
    ]);
    if (!account) throw notFound("Account");
    const pendingPlusTimed = dec(blocked._sum.blockedMargin ?? 0)
      .plus(dec(activeTimed._sum.stake ?? 0))
      .plus(dec(openStrategies._sum.marginRequired ?? 0));
    const funds = computeFunds({
      cashBalance: account.cashBalance,
      openingBalance: account.openingBalance,
      pendingOrderMargin: pendingPlusTimed,
      positions: positions.map((p) => {
        const inst = this.engine.getInstrument(p.instrumentId);
        return {
          netQuantity: p.netQuantity,
          averagePrice: p.averagePrice,
          multiplier: inst?.multiplier ?? 1,
          bps: inst ? marginBps(p.product, inst) : 10000,
          ltp: this.engine.getQuote(p.instrumentId)?.ltp ?? null,
        };
      }),
    });
    return {
      openingBalance: funds.openingBalance.toFixed(2),
      cashBalance: funds.cashBalance.toFixed(2),
      usedMargin: funds.usedMargin.toFixed(2),
      blockedForOrders: funds.blockedForOrders.toFixed(2),
      unrealizedPnl: funds.unrealizedPnl.toFixed(2),
      realizedPnl: funds.realizedPnl.toFixed(2),
      availableMargin: funds.availableMargin.toFixed(2),
      startingCapital: settings ? dec(settings.startingCapital).toFixed(2) : null,
      version: account.version,
      asOf: new Date().toISOString(),
    };
  }

  async listOrders(userId: string, scope: "today" | "open" | "history", limit: number, cursor?: { at: Date; id: string }) {
    const where: Record<string, unknown> = { userId };
    if (scope === "open") where.status = { in: PENDING };
    if (scope === "today") where.placedAt = { gte: istDayStart() };
    if (cursor) {
      where.OR = [{ placedAt: { lt: cursor.at } }, { placedAt: cursor.at, id: { lt: cursor.id } }];
    }
    const rows = await prisma().order.findMany({ where, orderBy: [{ placedAt: "desc" }, { id: "desc" }], take: limit + 1 });
    const page = rows.slice(0, limit);
    return { items: page.map((o) => orderDto(o, this.engine.getInstrument(o.instrumentId))), next: rows.length > limit ? page.at(-1) : undefined };
  }

  async listTrades(userId: string, limit: number, cursor?: { at: Date; id: string }) {
    const where: Record<string, unknown> = { userId };
    if (cursor) where.OR = [{ executedAt: { lt: cursor.at } }, { executedAt: cursor.at, id: { lt: cursor.id } }];
    const rows = await prisma().trade.findMany({
      where,
      orderBy: [{ executedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { order: { select: { orderNo: true } } },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((t) => tradeDto(t, this.engine.getInstrument(t.instrumentId), t.order.orderNo)),
      next: rows.length > limit ? page.at(-1) : undefined,
    };
  }

  /** Open intraday / carry-forward positions plus those closed today. Delivery (CNC) lives in holdings. */
  async listPositions(userId: string) {
    const rows = await prisma().position.findMany({
      where: {
        userId,
        product: { in: ["MIS", "NRML"] },
        OR: [{ netQuantity: { not: 0 } }, { updatedAt: { gte: istDayStart() } }],
      },
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((p) => {
      const inst = this.engine.getInstrument(p.instrumentId);
      const ltp = this.engine.getQuote(p.instrumentId)?.ltp ?? null;
      return {
        id: p.id,
        instrumentId: p.instrumentId,
        symbol: inst?.symbol ?? "",
        exchange: inst?.exchange ?? "",
        segment: inst?.segment ?? "",
        product: p.product,
        netQuantity: p.netQuantity,
        averagePrice: s(p.averagePrice),
        multiplier: inst?.multiplier.toFixed() ?? "1",
        realizedPnl: s(p.realizedPnl, 2),
        unrealizedPnl: ltp ? unrealizedPnl(p.netQuantity, p.averagePrice, ltp, inst?.multiplier ?? 1).toFixed(2) : "0.00",
        ltp: ltp?.toFixed() ?? null,
        buyQuantity: p.buyQuantity,
        buyValue: s(p.buyValue, 2),
        sellQuantity: p.sellQuantity,
        sellValue: s(p.sellValue, 2),
        updatedAt: p.updatedAt.toISOString(),
        version: p.version,
      };
    });
  }

  /** Delivery (CNC & MTF) holdings. */
  async listHoldings(userId: string) {
    const rows = await prisma().position.findMany({ where: { userId, product: { in: ["CNC", "MTF"] }, netQuantity: { gt: 0 } }, orderBy: { createdAt: "asc" } });
    return rows.map((p) => {
      const inst = this.engine.getInstrument(p.instrumentId);
      const q = this.engine.getQuote(p.instrumentId);
      const avg = dec(p.averagePrice);
      const invested = money(avg.mul(p.netQuantity));
      const current = q ? money(q.ltp.mul(p.netQuantity)) : invested;
      const pnl = current.minus(invested);
      const dayChange = q ? money(q.ltp.minus(q.prevClose).mul(p.netQuantity)) : ZERO;
      return {
        instrumentId: p.instrumentId,
        symbol: inst?.symbol ?? "",
        exchange: inst?.exchange ?? "",
        quantity: p.netQuantity,
        averagePrice: s(avg),
        ltp: q?.ltp.toFixed() ?? null,
        prevClose: q?.prevClose.toFixed() ?? null,
        investedValue: invested.toFixed(2),
        currentValue: current.toFixed(2),
        pnl: pnl.toFixed(2),
        pnlPct: invested.isZero() ? "0.00" : pnl.div(invested).mul(100).toFixed(2),
        dayChange: dayChange.toFixed(2),
      };
    });
  }

  async listFundTransactions(userId: string, limit: number, cursor?: { at: Date; id: string }) {
    const where: Record<string, unknown> = { userId };
    if (cursor) where.OR = [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }];
    const rows = await prisma().fundTransaction.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1 });
    const page = rows.slice(0, limit);
    return {
      items: page.map((t) => ({
        id: t.id,
        kind: t.kind,
        amount: s(t.amount, 2),
        balanceAfter: s(t.balanceAfter, 2),
        note: t.note,
        tradeId: t.tradeId,
        createdAt: t.createdAt.toISOString(),
      })),
      next: rows.length > limit ? page.at(-1) : undefined,
    };
  }
}
