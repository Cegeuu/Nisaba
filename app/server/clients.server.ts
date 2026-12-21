import { z } from "zod";
import { and, asc, eq, ilike, isNull } from "drizzle-orm";
import { client, type PartySnapshot } from "./schema";
import { db, type DbOrTx } from "./db.server";
import { decryptOptional, encryptOptional } from "./crypto.server";
import { defaultPeppolIdForVat, normalisePeppolId, normaliseVatNumber } from "~/lib/identifiers";

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));

export const clientSchema = z
  .object({
    kind: z.enum(["company", "person"]),
    name: z.string().trim().min(1, "required").max(200),
    contactName: optionalText(120),
    street: z.string().trim().min(1, "required").max(200),
    postalCode: z.string().trim().min(1, "required").max(20),
    city: z.string().trim().min(1, "required").max(100),
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "invalid_country"),
    vatNumber: optionalText(20),
    peppolId: optionalText(60),
    email: z.union([z.literal(""), z.email("invalid_email").max(254)]).optional().transform((v) => (v ? v : null)),
    phone: optionalText(40),
    language: z.enum(["nl", "en"]),
    paymentTermsDays: z
      .string()
      .optional()
      .transform((v) => (v ? Number(v) : null))
      .refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 120), "invalid_terms"),
    notes: optionalText(2000),
  })
  .transform((v, ctx) => {
    let vatNumber: string | null = null;
    if (v.kind === "company" && v.vatNumber) {
      vatNumber = normaliseVatNumber(v.vatNumber, v.country);
      if (!vatNumber) ctx.addIssue({ code: "custom", path: ["vatNumber"], message: "invalid_vat" });
    }
    let peppolId: string | null = null;
    if (v.kind === "company") {
      if (v.peppolId) {
        peppolId = normalisePeppolId(v.peppolId);
        if (!peppolId) ctx.addIssue({ code: "custom", path: ["peppolId"], message: "invalid_peppol" });
      } else if (vatNumber) {
        peppolId = defaultPeppolIdForVat(vatNumber);
      }
    }
    return { ...v, vatNumber, peppolId };
  });

export type ClientInput = z.infer<typeof clientSchema>;

const EMAIL = "client.email";
const PHONE = "client.phone";

function decode(row: typeof client.$inferSelect) {
  return { ...row, email: decryptOptional(row.emailEnc, EMAIL), phone: decryptOptional(row.phoneEnc, PHONE) };
}

export type Client = ReturnType<typeof decode>;

export async function listClients(search?: string) {
  const where = search
    ? and(isNull(client.archivedAt), ilike(client.name, `%${search.replace(/[%_\\]/g, "\\$&")}%`))
    : isNull(client.archivedAt);
  const rows = await db.select().from(client).where(where).orderBy(asc(client.name));
  return rows.map(decode);
}

export async function getClient(id: string, tx: DbOrTx = db): Promise<Client | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [row] = await tx.select().from(client).where(eq(client.id, id));
  return row ? decode(row) : null;
}

function toRow(input: ClientInput) {
  const { email, phone, ...rest } = input;
  return { ...rest, emailEnc: encryptOptional(email, EMAIL), phoneEnc: encryptOptional(phone, PHONE) };
}

export async function createClient(tx: DbOrTx, input: ClientInput) {
  const [row] = await tx.insert(client).values(toRow(input)).returning({ id: client.id });
  return row!.id;
}

export async function updateClient(tx: DbOrTx, id: string, input: ClientInput, previous: Client) {
  const row = toRow(input);
  // A changed VAT number or Peppol id needs a fresh check.
  const resetVat = previous.vatNumber !== input.vatNumber;
  const resetPeppol = previous.peppolId !== input.peppolId;
  await tx
    .update(client)
    .set({
      ...row,
      updatedAt: new Date(),
      ...(resetVat ? { vatCheckedAt: null, vatCheckValid: null, vatCheckName: null } : {}),
      ...(resetPeppol ? { peppolCheckedAt: null, peppolReachable: null } : {}),
    })
    .where(eq(client.id, id));
}

export async function archiveClient(tx: DbOrTx, id: string) {
  await tx.update(client).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(client.id, id));
}

export function clientSnapshot(c: Client): PartySnapshot {
  return {
    name: c.name,
    contactName: c.contactName,
    street: c.street,
    postalCode: c.postalCode,
    city: c.city,
    country: c.country,
    vatNumber: c.vatNumber,
    peppolId: c.peppolId,
    email: c.email,
  };
}
