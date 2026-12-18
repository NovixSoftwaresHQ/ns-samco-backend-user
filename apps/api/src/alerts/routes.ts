import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { alertInputSchema, type AlertService } from "./service.ts";

export function alertsRouter(alerts: AlertService): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/alerts", async (req, res) => {
    res.json({ items: await alerts.list(auth(req).userId) });
  });

  r.post("/alerts", async (req, res) => {
    const alert = await alerts.create(auth(req).userId, alertInputSchema.parse(req.body));
    res.status(201).json({ alert });
  });

  r.delete("/alerts/:id", async (req, res) => {
    const alert = await alerts.cancel(auth(req).userId, z.uuid().parse(req.params.id));
    res.json({ alert });
  });

  return r;
}
