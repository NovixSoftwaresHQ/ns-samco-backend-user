import { EventEmitter } from "node:events";

/**
 * In-process domain event bus. Services publish only AFTER their database
 * transaction commits; the realtime layer forwards events to authorised rooms.
 * Socket delivery is best-effort: clients re-fetch snapshots on reconnect.
 */
export type UserEventType =
  | "order.updated"
  | "trade.executed"
  | "positions.changed"
  | "funds.changed"
  | "notification.created"
  | "alert.updated"
  | "watchlists.changed"
  | "chat.message"
  | "timed.updated"
  | "gtt.updated"
  | "strategy.updated"
  | "guards.changed"
  | "bank.updated"
  | "withdraw.updated";

export interface UserEvent {
  userId: string;
  type: UserEventType;
  data: unknown;
}

export interface AdminEvent {
  type: "admin.activity";
  data: unknown;
}

class DomainEvents extends EventEmitter {
  user(userId: string, type: UserEventType, data: unknown): void {
    this.emit("user", { userId, type, data } satisfies UserEvent);
  }
  admin(data: unknown): void {
    this.emit("admin", { type: "admin.activity", data } satisfies AdminEvent);
  }
  adminChat(data: unknown): void {
    this.emit("admin-chat", data);
  }
  adminTimed(data: unknown): void {
    this.emit("admin-timed", data);
  }
  adminOtp(data: unknown): void {
    this.emit("admin-otp", data);
  }
  adminBank(data: unknown): void {
    this.emit("admin-bank", data);
  }
  adminWithdraw(data: unknown): void {
    this.emit("admin-withdraw", data);
  }
  marketStatus(data: unknown): void {
    this.emit("market-status", data);
  }
  userSuspended(userId: string): void {
    this.emit("user-suspended", userId);
  }
}

export const events = new DomainEvents();
events.setMaxListeners(50);
