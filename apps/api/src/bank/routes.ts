import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit/audit.ts";
import { auth, requireUser } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { events } from "../events.ts";
import { invalid } from "../lib/errors.ts";
import { reqId } from "../lib/http.ts";
import { createNotification } from "../notifications/service.ts";
import { messageDto, threadDto } from "../support/routes.ts";
import type { TradingService } from "../trading/service.ts";

const submitBankSchema = z
  .object({
    bankName: z.string().trim().min(2, "Enter bank name").max(120, "Bank name is too long"),
    accountNumber: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ""))
      .pipe(z.string().regex(/^[0-9]{6,22}$/, "Enter a valid bank account number (6–22 digits)")),
    ifscCode: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase().replace(/\s+/g, ""))
      .pipe(z.string().regex(/^[A-Z]{4}[A-Z0-9]{7}$/, "Enter a valid 11-character IFSC code (e.g. HDFC0001234)")),
  })
  .strict();

const withdrawRequestSchema = z
  .object({
    amount: z.coerce
      .number()
      .finite()
      .min(100, "Minimum withdrawal amount is ₹100")
      .max(100_000_000, "Amount exceeds limit"),
  })
  .strict();

export function bankAccountDto(b: {
  id: string;
  userId: string;
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  status: string;
  reviewNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: b.id,
    userId: b.userId,
    accountHolderName: b.accountHolderName,
    bankName: b.bankName,
    accountNumber: b.accountNumber,
    ifscCode: b.ifscCode,
    status: b.status as "PENDING" | "VERIFIED" | "REJECTED",
    reviewNote: b.reviewNote,
    reviewedAt: b.reviewedAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

export function bankRouter(trading: TradingService): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/bank-account", async (req, res) => {
    const userId = auth(req).userId;
    const row = await prisma().bankAccount.findUnique({ where: { userId } });
    res.json({ bankAccount: row ? bankAccountDto(row) : null });
  });

  r.post("/bank-account", async (req, res) => {
    const userId = auth(req).userId;
    const { bankName, accountNumber, ifscCode } = submitBankSchema.parse(req.body);

    const result = await prisma().$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, displayName: true, clientCode: true, phone: true },
      });
      const existing = await tx.bankAccount.findUnique({ where: { userId } });
      if (existing?.status === "VERIFIED") {
        throw invalid("Your verified bank account cannot be updated.");
      }
      const saved = await tx.bankAccount.upsert({
        where: { userId },
        create: {
          userId,
          accountHolderName: user.displayName,
          bankName,
          accountNumber,
          ifscCode,
          status: "PENDING",
          reviewNote: null,
          reviewedAt: null,
        },
        update: {
          accountHolderName: user.displayName,
          bankName,
          accountNumber,
          ifscCode,
          status: "PENDING",
          reviewNote: null,
          reviewedAt: null,
        },
      });

      const dto = bankAccountDto(saved);
      await audit(tx, {
        actorUserId: userId,
        action: "bank_account.submitted",
        entityType: "user",
        entityId: userId,
        before: existing ? bankAccountDto(existing) : undefined,
        after: dto,
        requestId: reqId(req),
      });

      const admins = await tx.user.findMany({
        where: { role: "ADMIN", status: "ACTIVE" },
        select: { id: true },
      });
      const adminNotifications = await Promise.all(
        admins.map((admin) =>
          createNotification(tx, {
            userId: admin.id,
            kind: "BANK_VERIFICATION",
            title: `Bank verification: ${user.displayName}`,
            body: `${user.clientCode} submitted ${bankName} (${ifscCode}, A/C ••••${accountNumber.slice(-4)}).`,
            linkPath: `/admin/users/${userId}`,
          }),
        ),
      );

      return { dto, user, admins, adminNotifications };
    });

    events.user(userId, "bank.updated", result.dto);
    events.adminBank({
      bankAccount: result.dto,
      user: {
        id: result.user.id,
        displayName: result.user.displayName,
        clientCode: result.user.clientCode,
        phone: result.user.phone,
      },
    });
    for (let i = 0; i < result.admins.length; i++) {
      events.user(result.admins[i]!.id, "notification.created", result.adminNotifications[i]!);
    }

    res.status(201).json({ bankAccount: result.dto });
  });

  r.post("/withdraw-request", async (req, res) => {
    const userId = auth(req).userId;
    const { amount } = withdrawRequestSchema.parse(req.body);

    const bank = await prisma().bankAccount.findUnique({ where: { userId } });
    if (!bank || bank.status !== "VERIFIED") {
      throw invalid("Your bank account must be verified before submitting a withdrawal request.");
    }

    const funds = await trading.getFunds(userId);
    const available = Number(funds.availableMargin);
    if (amount > available) {
      throw invalid(
        `Insufficient withdrawable balance (₹${available.toLocaleString("en-IN", { maximumFractionDigits: 2 })} available).`,
      );
    }

    const result = await prisma().$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, displayName: true, clientCode: true, phone: true },
      });

      await audit(tx, {
        actorUserId: userId,
        action: "withdraw_request.submitted",
        entityType: "user",
        entityId: userId,
        after: {
          amount,
          bankName: bank.bankName,
          accountNumber: bank.accountNumber,
          ifscCode: bank.ifscCode,
        },
        requestId: reqId(req),
      });

      const chatBody = [
        `Withdrawal Request: ₹${amount.toLocaleString("en-IN")}`,
        `Bank: ${bank.bankName}`,
        `Account Holder: ${bank.accountHolderName}`,
        `Account Number: ${bank.accountNumber}`,
        `IFSC: ${bank.ifscCode}`,
      ].join("\n");
      const rawPreview = `Withdrawal Request: ₹${amount.toLocaleString("en-IN")} (${bank.bankName})`;
      const preview = rawPreview.length > 110 ? `${rawPreview.slice(0, 107)}…` : rawPreview;
      const now = new Date();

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
          body: chatBody,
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
            kind: "WITHDRAW_REQUEST",
            title: `Withdrawal ₹${amount.toLocaleString("en-IN")}: ${user.displayName}`,
            body: `${user.clientCode} requested ₹${amount.toLocaleString("en-IN")} to ${bank.bankName} (${bank.ifscCode}).`,
            linkPath: `/admin/chat?userId=${userId}`,
          }),
        ),
      );

      const userNotification = await createNotification(tx, {
        userId,
        kind: "WITHDRAW_REQUEST",
        title: `Withdrawal request ₹${amount.toLocaleString("en-IN")}`,
        body: `Submitted to verified ${bank.bankName} (${bank.ifscCode}).`,
        linkPath: "/funds",
      });

      return {
        admins,
        adminNotifications,
        userNotification,
        thread: threadDto(thread),
        message: messageDto(message),
      };
    });

    events.user(userId, "chat.message", { thread: result.thread, message: result.message });
    events.adminChat({ thread: result.thread, message: result.message });
    for (let i = 0; i < result.admins.length; i++) {
      events.user(result.admins[i]!.id, "notification.created", result.adminNotifications[i]!);
    }
    events.user(userId, "notification.created", result.userNotification);

    res.status(201).json({
      ok: true,
      amount,
      bankAccount: bankAccountDto(bank),
    });
  });

  return r;
}
