import type { Tx } from "../db.ts";

export interface NotificationInput {
  userId: string;
  kind:
    | "ORDER_EXECUTED"
    | "ORDER_REJECTED"
    | "ORDER_CANCELLED"
    | "ORDER_TRIGGERED"
    | "ALERT_TRIGGERED"
    | "FUNDS_RESET"
    | "ACCOUNT"
    | "SUPPORT_MESSAGE"
    | "SUPPORT_REPLY"
    | "TIMED_TRADE_WON"
    | "TIMED_TRADE_LOST"
    | "LOGIN_OTP_REQUEST"
    | "NEW_KYC_REVIEW"
    | "ACCOUNT_ACTIVATED"
    | "GTT_TRIGGERED"
    | "PNL_GUARD_SQUAREOFF"
    | "STRATEGY_EXECUTED"
    | "BANK_VERIFICATION"
    | "BANK_VERIFIED"
    | "BANK_REJECTED"
    | "WITHDRAW_REQUEST"
    | "WITHDRAW_PROCESSED"
    | "WITHDRAW_REJECTED";
  title: string;
  body: string;
  linkPath?: string;
}

const SAFE_LINK = /^\/[a-zA-Z0-9/_\-?=&.%]*$/;

export async function createNotification(tx: Tx, input: NotificationInput) {
  const linkPath = input.linkPath && SAFE_LINK.test(input.linkPath) && !input.linkPath.startsWith("//") ? input.linkPath : null;
  const row = await tx.notification.create({
    data: {
      userId: input.userId,
      kind: input.kind,
      title: input.title.slice(0, 120),
      body: input.body.slice(0, 500),
      linkPath,
    },
  });
  return notificationDto(row);
}

export function notificationDto(n: { id: string; kind: string; title: string; body: string; linkPath: string | null; readAt: Date | null; createdAt: Date }) {
  return {
    id: n.id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    linkPath: n.linkPath,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}
export type NotificationDto = ReturnType<typeof notificationDto>;
