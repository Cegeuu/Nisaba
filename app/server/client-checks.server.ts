// Runs the VIES and Peppol directory checks for a client and stores the result.
import { eq } from "drizzle-orm";
import { client } from "./schema";
import { db } from "./db.server";
import { getClient } from "./clients.server";
import { checkVat, lookupPeppol } from "./lookups.server";

export async function refreshClientChecks(id: string) {
  const c = await getClient(id);
  if (!c) return;
  const updates: Partial<typeof client.$inferInsert> = {};
  if (c.vatNumber) {
    const vies = await checkVat(c.vatNumber);
    if (vies.status !== "unavailable") {
      updates.vatCheckedAt = new Date();
      updates.vatCheckValid = vies.status === "valid";
      updates.vatCheckName = vies.status === "valid" ? vies.name : null;
    }
  }
  if (c.peppolId) {
    const p = await lookupPeppol(c.peppolId);
    if (p.status !== "unavailable") {
      updates.peppolCheckedAt = new Date();
      updates.peppolReachable = p.status === "found";
    }
  }
  if (Object.keys(updates).length) await db.update(client).set(updates).where(eq(client.id, id));
}
