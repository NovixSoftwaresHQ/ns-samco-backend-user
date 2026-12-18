import type { Tx } from "../db.ts";

const SECRET_KEYS = /pass(word)?|token|secret|hash|cookie|authorization/i;

/** Removes secret-looking keys before anything is written to the audit trail. */
export function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[redacted]" : redact(v);
    }
    return out;
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

export interface AuditInput {
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId?: string | null;
}

export async function audit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.auditEvent.create({
    data: {
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before === undefined ? undefined : (JSON.parse(JSON.stringify(redact(input.before))) as object),
      after: input.after === undefined ? undefined : (JSON.parse(JSON.stringify(redact(input.after))) as object),
      reason: input.reason ?? null,
      requestId: input.requestId ?? null,
    },
  });
}
