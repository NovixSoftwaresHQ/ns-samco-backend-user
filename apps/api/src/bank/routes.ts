import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit/audit.ts";
import { auth, requireUser } from "../auth/middleware.ts";
import { lockUser, prisma, withTx } from "../db.ts";
import { events } from "../events.ts";
import { dec, money } from "../lib/decimal.ts";
import { invalid } from "../lib/errors.ts";
import { reqId } from "../lib/http.ts";
import { createNotification } from "../notifications/service.ts";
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

export function withdrawRequestDto(w: {
  id: string;
  userId: string;
  amount: { toFixed: (dp: number) => string } | string | number;
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  status: string;
  note: string | null;
  processedBy: string | null;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: w.id,
    userId: w.userId,
    amount: dec(w.amount as string).toFixed(2),
    accountHolderName: w.accountHolderName,
    bankName: w.bankName,
    accountNumber: w.accountNumber,
    ifscCode: w.ifscCode,
    status: w.status as "PENDING" | "PROCESSED" | "REJECTED",
    note: w.note,
    processedBy: w.processedBy,
    processedAt: w.processedAt?.toISOString() ?? null,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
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

  r.get("/withdraw-requests", async (req, res) => {
    const userId = auth(req).userId;
    const rows = await prisma().withdrawRequest.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    res.json({ items: rows.map(withdrawRequestDto) });
  });

  r.post("/withdraw-request", async (req, res) => {
    const userId = auth(req).userId;
    const { amount } = withdrawRequestSchema.parse(req.body);

    const bank = await prisma().bankAccount.findUnique({ where: { userId } });
    if (!bank || bank.status !== "VERIFIED") {
      throw invalid("Your bank account must be verified before submitting a withdrawal request.");
    }

    const requested = money(dec(amount));

    const result = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const [funds, pendingAgg] = await Promise.all([
        trading.getFunds(userId),
        tx.withdrawRequest.aggregate({
          where: { userId, status: "PENDING" },
          _sum: { amount: true },
        }),
      ]);
      const available = dec(funds.availableMargin);
      const pendingTotal = dec(pendingAgg._sum.amount ?? 0);
      const remaining = available.minus(pendingTotal);
      if (requested.gt(remaining)) {
        const remainingNum = Math.max(0, Number(remaining.toFixed(2)));
        throw invalid(
          pendingTotal.gt(0)
            ? `Only ₹${remainingNum.toLocaleString("en-IN", { maximumFractionDigits: 2 })} withdrawable (₹${Number(pendingTotal.toFixed(2)).toLocaleString("en-IN", { maximumFractionDigits: 2 })} already pending).`
            : `Insufficient withdrawable balance (₹${remainingNum.toLocaleString("en-IN", { maximumFractionDigits: 2 })} available).`,
        );
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, displayName: true, clientCode: true, phone: true, email: true, status: true },
      });

      const created = await tx.withdrawRequest.create({
        data: {
          userId,
          amount: requested.toFixed(2),
          accountHolderName: bank.accountHolderName,
          bankName: bank.bankName,
          accountNumber: bank.accountNumber,
          ifscCode: bank.ifscCode,
          status: "PENDING",
        },
      });
      const withdrawDto = withdrawRequestDto(created);

      await audit(tx, {
        actorUserId: userId,
        action: "withdraw_request.submitted",
        entityType: "user",
        entityId: userId,
        after: withdrawDto,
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
        withdrawDto,
        user,
        admins,
        adminNotifications,
        userNotification,
      };
    });

    events.user(userId, "withdraw.updated", result.withdrawDto);
    events.adminWithdraw({
      withdrawRequest: result.withdrawDto,
      user: {
        id: result.user.id,
        displayName: result.user.displayName,
        clientCode: result.user.clientCode,
        phone: result.user.phone,
        email: result.user.email,
        status: result.user.status,
      },
    });
    for (let i = 0; i < result.admins.length; i++) {
      events.user(result.admins[i]!.id, "notification.created", result.adminNotifications[i]!);
    }
    events.user(userId, "notification.created", result.userNotification);

    res.status(201).json({
      ok: true,
      amount,
      bankAccount: bankAccountDto(bank),
      withdrawRequest: result.withdrawDto,
    });
  });

  return r;
}
