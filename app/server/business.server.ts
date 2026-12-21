import { z } from "zod";
import { eq } from "drizzle-orm";
import { businessProfile, type PartySnapshot } from "./schema";
import { db, type DbOrTx } from "./db.server";
import { decryptField, encryptField } from "./crypto.server";
import { normaliseEnterpriseNumber, normaliseIban } from "~/lib/identifiers";
import { isIsoDate } from "~/lib/dates";

const IBAN_PURPOSE = "business_profile.iban";

const optionalText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === "" ? null : v));

export const businessSchema = z.object({
  legalName: z.string().trim().min(1, "required").max(200),
  tradeName: optionalText(200),
  street: z.string().trim().min(1, "required").max(200),
  postalCode: z.string().trim().min(1, "required").max(20),
  city: z.string().trim().min(1, "required").max(100),
  enterpriseNumber: z
    .string()
    .transform((v) => normaliseEnterpriseNumber(v))
    .refine((v): v is string => v !== null, "invalid_enterprise_number"),
  vatRegistered: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  iban: z
    .string()
    .transform((v) => normaliseIban(v))
    .refine((v): v is string => v !== null, "invalid_iban"),
  bic: optionalText(11).refine((v) => v === null || /^[A-Z0-9]{8}([A-Z0-9]{3})?$/i.test(v), "invalid_bic"),
  email: z.email("invalid_email").max(254),
  phone: optionalText(40),
  website: optionalText(200),
  paymentTermsDays: z.coerce.number().int().min(0).max(120),
  vatRegime: z.enum(["exempt_small", "standard"]),
  vatRegimeSince: z.string().refine(isIsoDate, "invalid_date"),
  accountableCopyEnabled: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  accountableAddress: z.email("invalid_email").max(254),
  invoiceFooter: optionalText(500),
});

export type BusinessInput = z.infer<typeof businessSchema>;

export async function getBusiness(tx: DbOrTx = db) {
  const [row] = await tx.select().from(businessProfile).where(eq(businessProfile.id, 1));
  if (!row) return null;
  return { ...row, iban: decryptField(row.ibanEnc, IBAN_PURPOSE) };
}

export type Business = NonNullable<Awaited<ReturnType<typeof getBusiness>>>;

/** Fields that change who gets paid or who issues the invoice need a fresh passkey touch. */
export function identityChanged(current: Business | null, next: BusinessInput): string[] {
  if (!current) return [];
  const changed: string[] = [];
  if (current.iban !== next.iban) changed.push("iban");
  if (current.enterpriseNumber !== next.enterpriseNumber) changed.push("enterpriseNumber");
  if (current.legalName !== next.legalName) changed.push("legalName");
  if (current.vatRegistered !== next.vatRegistered) changed.push("vatRegistered");
  return changed;
}

export async function saveBusiness(tx: DbOrTx, input: BusinessInput) {
  const { iban, ...rest } = input;
  const values = { ...rest, country: "BE", ibanEnc: encryptField(iban, IBAN_PURPOSE), updatedAt: new Date() };
  await tx
    .insert(businessProfile)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: businessProfile.id, set: values });
}

export function sellerSnapshot(b: Business): PartySnapshot {
  return {
    name: b.legalName,
    tradeName: b.tradeName,
    street: b.street,
    postalCode: b.postalCode,
    city: b.city,
    country: b.country,
    vatNumber: b.vatRegistered ? `BE${b.enterpriseNumber}` : null,
    enterpriseNumber: b.enterpriseNumber,
    peppolId: `0208:${b.enterpriseNumber}`,
    email: b.email,
    phone: b.phone,
    website: b.website,
    iban: b.iban,
    bic: b.bic,
    footer: b.invoiceFooter,
  };
}
