import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { events } from "../events.ts";
import { AppError, notFound } from "../lib/errors.ts";
import type { MarketEngine } from "../market/engine.ts";

const MAX_ITEMS = 50;
const slotSchema = z.coerce.number().int().min(1).max(5);

export function watchlistRouter(engine: MarketEngine): Router {
  const r = Router();
  r.use(requireUser);

  async function load(userId: string) {
    const lists = await prisma().watchlist.findMany({
      where: { userId },
      orderBy: { slot: "asc" },
      include: { items: { orderBy: { sortOrder: "asc" } } },
    });
    return lists.map((wl) => ({
      id: wl.id,
      slot: wl.slot,
      name: wl.name,
      items: wl.items
        .filter((it) => engine.getInstrument(it.instrumentId)?.enabled)
        .map((it) => ({ instrumentId: it.instrumentId, symbol: engine.getInstrument(it.instrumentId)?.symbol ?? "" })),
    }));
  }

  async function mine(userId: string, slot: number) {
    const wl = await prisma().watchlist.findUnique({ where: { userId_slot: { userId, slot } } });
    if (!wl) throw notFound("Watchlist");
    return wl;
  }

  function changed(userId: string) {
    events.user(userId, "watchlists.changed", {});
  }

  r.get("/watchlists", async (req, res) => {
    res.json({ items: await load(auth(req).userId) });
  });

  r.patch("/watchlists/:slot", async (req, res) => {
    const userId = auth(req).userId;
    const slot = slotSchema.parse(req.params.slot);
    const body = z.object({ name: z.string().trim().min(1).max(24) }).strict().parse(req.body);
    const wl = await mine(userId, slot);
    await prisma().watchlist.update({ where: { id: wl.id }, data: { name: body.name } });
    changed(userId);
    res.json({ items: await load(userId) });
  });

  r.post("/watchlists/:slot/items", async (req, res) => {
    const userId = auth(req).userId;
    const slot = slotSchema.parse(req.params.slot);
    const body = z.object({ instrumentId: z.uuid() }).strict().parse(req.body);
    const inst = engine.getInstrument(body.instrumentId);
    if (!inst || !inst.enabled) throw notFound("Instrument");
    const wl = await mine(userId, slot);
    await prisma().$transaction(async (tx) => {
      const count = await tx.watchlistItem.count({ where: { watchlistId: wl.id } });
      if (count >= MAX_ITEMS) throw new AppError(422, "VALIDATION_FAILED", `A watchlist can hold up to ${MAX_ITEMS} instruments`);
      const max = await tx.watchlistItem.aggregate({ where: { watchlistId: wl.id }, _max: { sortOrder: true } });
      await tx.watchlistItem.upsert({
        where: { watchlistId_instrumentId: { watchlistId: wl.id, instrumentId: inst.id } },
        create: { watchlistId: wl.id, instrumentId: inst.id, sortOrder: (max._max.sortOrder ?? -1) + 1 },
        update: {},
      });
    });
    changed(userId);
    res.status(201).json({ items: await load(userId) });
  });

  r.delete("/watchlists/:slot/items/:instrumentId", async (req, res) => {
    const userId = auth(req).userId;
    const slot = slotSchema.parse(req.params.slot);
    const instrumentId = z.uuid().parse(req.params.instrumentId);
    const wl = await mine(userId, slot);
    await prisma().watchlistItem.deleteMany({ where: { watchlistId: wl.id, instrumentId } });
    changed(userId);
    res.json({ items: await load(userId) });
  });

  r.put("/watchlists/:slot/order", async (req, res) => {
    const userId = auth(req).userId;
    const slot = slotSchema.parse(req.params.slot);
    const body = z.object({ instrumentIds: z.array(z.uuid()).max(MAX_ITEMS) }).strict().parse(req.body);
    const wl = await mine(userId, slot);
    await prisma().$transaction(async (tx) => {
      for (const [idx, instrumentId] of body.instrumentIds.entries()) {
        await tx.watchlistItem.updateMany({ where: { watchlistId: wl.id, instrumentId }, data: { sortOrder: idx } });
      }
    });
    changed(userId);
    res.json({ items: await load(userId) });
  });

  return r;
}
