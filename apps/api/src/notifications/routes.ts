import { Router } from "express";
import { z } from "zod";
import { auth, requireAuth } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { notFound } from "../lib/errors.ts";
import { limitSchema } from "../lib/http.ts";
import { notificationDto } from "./service.ts";

export function notificationsRouter(): Router {
  const r = Router();
  r.use(requireAuth);

  r.get("/notifications", async (req, res) => {
    const userId = auth(req).userId;
    const limit = limitSchema.parse(req.query.limit);
    const [rows, unread] = await Promise.all([
      prisma().notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: limit }),
      prisma().notification.count({ where: { userId, readAt: null } }),
    ]);
    res.json({ items: rows.map(notificationDto), unread });
  });

  r.post("/notifications/:id/read", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const result = await prisma().notification.updateMany({ where: { id, userId: auth(req).userId, readAt: null }, data: { readAt: new Date() } });
    if (result.count === 0) {
      const exists = await prisma().notification.findFirst({ where: { id, userId: auth(req).userId }, select: { id: true } });
      if (!exists) throw notFound("Notification");
    }
    res.json({ ok: true });
  });

  r.post("/notifications/read-all", async (req, res) => {
    await prisma().notification.updateMany({ where: { userId: auth(req).userId, readAt: null }, data: { readAt: new Date() } });
    res.json({ ok: true });
  });

  return r;
}
