import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { decodeCursor, encodeCursor, limitSchema, reqId } from "../lib/http.ts";
import { invalid } from "../lib/errors.ts";
import { modifyInputSchema, orderInputSchema, type TradingService } from "./service.ts";

const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid Idempotency-Key header");

export function tradingRouter(trading: TradingService): Router {
  const r = Router();
  r.use(requireUser);

  r.post("/orders", async (req, res) => {
    const header = req.get("idempotency-key");
    const key = header ? idempotencyKey.parse(header) : undefined;
    const input = orderInputSchema.parse(req.body);
    const order = await trading.placeOrder(auth(req).userId, input, key);
    res.status(order.status === "REJECTED" ? 200 : 201).json({ order });
  });

  r.get("/orders", async (req, res) => {
    const scope = z.enum(["today", "open", "history"]).default("today").parse(req.query.scope);
    const limit = limitSchema.parse(req.query.limit);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    if (req.query.cursor && !cursor) throw invalid("Invalid cursor");
    const page = await trading.listOrders(auth(req).userId, scope, limit, cursor);
    res.json({ items: page.items, nextCursor: page.next ? encodeCursor(page.next.placedAt, page.next.id) : null });
  });

  r.patch("/orders/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const order = await trading.modifyOrder(auth(req).userId, id, modifyInputSchema.parse(req.body));
    res.json({ order });
  });

  r.post("/orders/:id/cancel", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const order = await trading.cancelOrder(auth(req).userId, id);
    res.json({ order });
  });

  r.get("/trades", async (req, res) => {
    const limit = limitSchema.parse(req.query.limit);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    const page = await trading.listTrades(auth(req).userId, limit, cursor);
    res.json({ items: page.items, nextCursor: page.next ? encodeCursor(page.next.executedAt, page.next.id) : null });
  });

  r.get("/positions", async (req, res) => {
    res.json({ items: await trading.listPositions(auth(req).userId) });
  });

  r.get("/holdings", async (req, res) => {
    res.json({ items: await trading.listHoldings(auth(req).userId) });
  });

  r.get("/funds", async (req, res) => {
    res.json({ funds: await trading.getFunds(auth(req).userId) });
  });

  r.get("/funds/transactions", async (req, res) => {
    const limit = limitSchema.parse(req.query.limit);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    const page = await trading.listFundTransactions(auth(req).userId, limit, cursor);
    res.json({ items: page.items, nextCursor: page.next ? encodeCursor(page.next.createdAt, page.next.id) : null });
  });

  r.post("/funds/reset", async (req, res) => {
    const me = auth(req);
    const funds = await trading.resetFunds(me.userId, { id: me.userId, role: "USER" }, null, reqId(req));
    res.json({ funds });
  });

  return r;
}
