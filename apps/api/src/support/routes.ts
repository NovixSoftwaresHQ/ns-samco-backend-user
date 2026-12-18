import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { events } from "../events.ts";
import { createNotification } from "../notifications/service.ts";

const messageBodySchema = z
  .object({
    body: z.string().trim().min(1, "Enter a message").max(2000, "Message is too long (max 2000 chars)"),
  })
  .strict();

export function threadDto(t: {
  id: string;
  userId: string;
  status: string;
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessageAt: Date;
  lastMessagePreview: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: t.id,
    userId: t.userId,
    status: t.status,
    unreadByAdmin: t.unreadByAdmin,
    unreadByUser: t.unreadByUser,
    lastMessageAt: t.lastMessageAt.toISOString(),
    lastMessagePreview: t.lastMessagePreview,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function messageDto(m: {
  id: string;
  threadId: string;
  senderUserId: string;
  senderRole: string;
  body: string;
  createdAt: Date;
  sender?: { displayName: string; clientCode: string } | null;
}) {
  return {
    id: m.id,
    threadId: m.threadId,
    senderUserId: m.senderUserId,
    senderRole: m.senderRole,
    senderName: m.sender?.displayName ?? (m.senderRole === "ADMIN" ? "Support" : "You"),
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  };
}

export function supportRouter(): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/support/thread", async (req, res) => {
    const userId = auth(req).userId;
    const thread = await prisma().supportThread.findUnique({ where: { userId } });
    if (!thread) {
      res.json({ thread: null, messages: [] });
      return;
    }
    const messages = await prisma().supportMessage.findMany({
      where: { threadId: thread.id },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: { sender: { select: { displayName: true, clientCode: true } } },
    });
    res.json({
      thread: threadDto(thread),
      messages: messages.map(messageDto),
    });
  });

  r.post("/support/messages", async (req, res) => {
    const userId = auth(req).userId;
    const { body } = messageBodySchema.parse(req.body);
    const preview = body.length > 110 ? `${body.slice(0, 107)}…` : body;
    const now = new Date();

    const result = await prisma().$transaction(async (tx) => {
      const sender = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, displayName: true, clientCode: true },
      });
      const thread = await tx.supportThread.upsert({
        where: { userId },
        create: {
          userId,
          status: "OPEN",
          unreadByAdmin: 1,
          unreadByUser: 0,
          lastMessageAt: now,
          lastMessagePreview: preview,
        },
        update: {
          status: "OPEN",
          unreadByAdmin: { increment: 1 },
          lastMessageAt: now,
          lastMessagePreview: preview,
        },
      });
      const message = await tx.supportMessage.create({
        data: {
          threadId: thread.id,
          senderUserId: userId,
          senderRole: "USER",
          body,
          createdAt: now,
        },
        include: { sender: { select: { displayName: true, clientCode: true } } },
      });

      const admins = await tx.user.findMany({
        where: { role: "ADMIN", status: "ACTIVE" },
        select: { id: true },
      });
      const adminNotifications = await Promise.all(
        admins.map((admin) =>
          createNotification(tx, {
            userId: admin.id,
            kind: "SUPPORT_MESSAGE",
            title: `Query from ${sender.displayName}`,
            body: `${sender.clientCode}: ${preview}`,
            linkPath: `/admin/chat?userId=${userId}`,
          }),
        ),
      );

      return { thread: threadDto(thread), message: messageDto(message), adminNotifications, admins };
    });

    events.user(userId, "chat.message", { thread: result.thread, message: result.message });
    events.adminChat({ thread: result.thread, message: result.message });
    for (let i = 0; i < result.admins.length; i++) {
      events.user(result.admins[i]!.id, "notification.created", result.adminNotifications[i]!);
    }

    res.status(201).json({ thread: result.thread, message: result.message });
  });

  r.post("/support/read", async (req, res) => {
    const userId = auth(req).userId;
    await prisma().$transaction(async (tx) => {
      await tx.supportThread.updateMany({ where: { userId, unreadByUser: { gt: 0 } }, data: { unreadByUser: 0 } });
      await tx.notification.updateMany({
        where: { userId, kind: "SUPPORT_REPLY", readAt: null },
        data: { readAt: new Date() },
      });
    });
    res.json({ ok: true });
  });

  return r;
}
