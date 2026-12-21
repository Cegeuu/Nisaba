// Tamper-evident audit log. Every event stores the hash of the previous one, so
// removing or editing a row breaks the chain. The app's database role can only
// insert into this table; a trigger blocks updates and deletes as well.
import { desc, asc } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { auditEvent } from "./schema";
import { db, type DbOrTx } from "./db.server";
import { sha256 } from "./crypto.server";

export interface AuditInput {
  actor?: "owner" | "system" | "cli";
  action: string;
  entity?: string;
  entityId?: string;
  ip?: string | null;
  /** Short, non-sensitive summary. Never put tokens, IBANs or invoice contents here. */
  summary?: Record<string, unknown>;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export function hashEvent(prevHash: Buffer | null, e: { at: Date; actor: string; action: string; entity: string | null; entityId: string | null; ip: string | null; summary: Record<string, unknown> }): Buffer {
  const payload = canonical({
    prev: prevHash ? prevHash.toString("hex") : null,
    at: e.at.toISOString(),
    actor: e.actor,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId,
    ip: e.ip,
    summary: e.summary,
  });
  return sha256(payload);
}

/** Writes one audit event. Call inside the same transaction as the change it records. */
export async function audit(tx: DbOrTx, input: AuditInput) {
  // Serialise writers so the chain stays linear.
  await tx.execute(sql`select pg_advisory_xact_lock(7401)`);
  const [last] = await tx.select({ hash: auditEvent.hash }).from(auditEvent).orderBy(desc(auditEvent.id)).limit(1);
  const at = new Date(Math.floor(Date.now() / 1000) * 1000);
  const row = {
    at,
    actor: input.actor ?? "owner",
    action: input.action,
    entity: input.entity ?? null,
    entityId: input.entityId ?? null,
    ip: input.ip ?? null,
    summary: input.summary ?? {},
  };
  const prevHash = last?.hash ?? null;
  await tx.insert(auditEvent).values({ ...row, prevHash, hash: hashEvent(prevHash, row) });
}

/** Recomputes the whole chain. Returns the id of the first broken event, or null. */
export async function verifyAuditChain(): Promise<number | null> {
  const rows = await db.select().from(auditEvent).orderBy(asc(auditEvent.id));
  let prev: Buffer | null = null;
  for (const r of rows) {
    const expected = hashEvent(prev, r);
    const prevOk = (prev === null && r.prevHash === null) || (prev !== null && r.prevHash !== null && prev.equals(r.prevHash));
    if (!prevOk || !expected.equals(r.hash)) return r.id;
    prev = r.hash;
  }
  return null;
}
