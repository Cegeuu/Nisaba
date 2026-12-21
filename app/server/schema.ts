// Drizzle table definitions. They mirror db/migrations/*.sql, which is the
// source of truth (constraints, triggers and grants live there).
import {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const day = (name: string) => date(name, { mode: "string" });
const cents = (name: string) => bigint(name, { mode: "number" });

export const appUser = pgTable("app_user", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayName: text("display_name").notNull(),
  email: text("email").notNull(),
  locale: text("locale").$type<"nl" | "en">().notNull().default("nl"),
  idleTimeoutMinutes: integer("idle_timeout_minutes").notNull().default(30),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const passkey = pgTable("passkey", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  publicKey: bytea("public_key").notNull(),
  counter: bigint("counter", { mode: "number" }).notNull().default(0),
  transports: text("transports").array().notNull().default([]),
  deviceType: text("device_type").notNull(),
  backedUp: boolean("backed_up").notNull().default(false),
  nickname: text("nickname").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastUsedAt: ts("last_used_at"),
});

export const session = pgTable("session", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: bytea("token_hash").notNull(),
  userId: uuid("user_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  reauthAt: ts("reauth_at"),
  restricted: boolean("restricted").notNull().default(false),
  userAgent: text("user_agent"),
  revokedAt: ts("revoked_at"),
});

export const recoveryCode = pgTable("recovery_code", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  codeHash: text("code_hash").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const setupToken = pgTable("setup_token", {
  tokenHash: bytea("token_hash").primaryKey(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const authChallenge = pgTable("auth_challenge", {
  id: uuid("id").primaryKey().defaultRandom(),
  challenge: text("challenge").notNull(),
  purpose: text("purpose").$type<"setup" | "login" | "reauth" | "add-passkey">().notNull(),
  sessionId: uuid("session_id"),
  expiresAt: ts("expires_at").notNull(),
});

export const auditEvent = pgTable("audit_event", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  at: ts("at").notNull().defaultNow(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  ip: text("ip"),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  prevHash: bytea("prev_hash"),
  hash: bytea("hash").notNull(),
});

export const businessProfile = pgTable("business_profile", {
  id: integer("id").primaryKey().default(1),
  legalName: text("legal_name").notNull(),
  tradeName: text("trade_name"),
  street: text("street").notNull(),
  postalCode: text("postal_code").notNull(),
  city: text("city").notNull(),
  country: char("country", { length: 2 }).notNull().default("BE"),
  enterpriseNumber: text("enterprise_number").notNull(),
  vatRegistered: boolean("vat_registered").notNull().default(true),
  ibanEnc: text("iban_enc").notNull(),
  bic: text("bic"),
  email: text("email").notNull(),
  phone: text("phone"),
  website: text("website"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(30),
  vatRegime: text("vat_regime").$type<"exempt_small" | "standard">().notNull().default("exempt_small"),
  vatRegimeSince: day("vat_regime_since").notNull(),
  accountableCopyEnabled: boolean("accountable_copy_enabled").notNull().default(false),
  accountableAddress: text("accountable_address").notNull().default("revenue@accountable.eu"),
  invoiceFooter: text("invoice_footer"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const client = pgTable("client", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").$type<"company" | "person">().notNull(),
  name: text("name").notNull(),
  contactName: text("contact_name"),
  street: text("street").notNull(),
  postalCode: text("postal_code").notNull(),
  city: text("city").notNull(),
  country: char("country", { length: 2 }).notNull(),
  vatNumber: text("vat_number"),
  vatCheckedAt: ts("vat_checked_at"),
  vatCheckValid: boolean("vat_check_valid"),
  vatCheckName: text("vat_check_name"),
  peppolId: text("peppol_id"),
  peppolCheckedAt: ts("peppol_checked_at"),
  peppolReachable: boolean("peppol_reachable"),
  emailEnc: text("email_enc"),
  phoneEnc: text("phone_enc"),
  language: text("language").$type<"nl" | "en">().notNull().default("nl"),
  paymentTermsDays: integer("payment_terms_days"),
  notes: text("notes"),
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const lineTemplate = pgTable("line_template", {
  id: uuid("id").primaryKey().defaultRandom(),
  description: text("description").notNull(),
  unitPriceCents: cents("unit_price_cents").notNull(),
  supplyKind: text("supply_kind").$type<"goods" | "services">().notNull(),
  vatRate: integer("vat_rate").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const numberSequence = pgTable(
  "number_sequence",
  {
    docType: text("doc_type").$type<"invoice" | "credit_note">().notNull(),
    year: integer("year").notNull(),
    nextValue: integer("next_value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.docType, t.year] })],
);

export interface PartySnapshot {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  vatNumber: string | null;
  enterpriseNumber?: string | null;
  peppolId?: string | null;
  email?: string | null;
  contactName?: string | null;
  iban?: string;
  bic?: string | null;
  phone?: string | null;
  website?: string | null;
  tradeName?: string | null;
  footer?: string | null;
}

export const document = pgTable("document", {
  id: uuid("id").primaryKey().defaultRandom(),
  docType: text("doc_type").$type<"invoice" | "credit_note">().notNull(),
  status: text("status").$type<"draft" | "issued" | "paid">().notNull().default("draft"),
  number: text("number"),
  clientId: uuid("client_id").notNull(),
  clientSnapshot: jsonb("client_snapshot").$type<PartySnapshot>(),
  sellerSnapshot: jsonb("seller_snapshot").$type<PartySnapshot>(),
  language: text("language").$type<"nl" | "en">().notNull().default("nl"),
  issueDate: day("issue_date"),
  supplyDate: day("supply_date"),
  dueDate: day("due_date"),
  currency: char("currency", { length: 3 }).notNull().default("EUR"),
  vatRegime: text("vat_regime").$type<"exempt_small" | "standard">(),
  structuredRef: text("structured_ref"),
  buyerReference: text("buyer_reference"),
  publicNote: text("public_note"),
  subtotalCents: cents("subtotal_cents").notNull().default(0),
  vatCents: cents("vat_cents").notNull().default(0),
  totalCents: cents("total_cents").notNull().default(0),
  creditedDocumentId: uuid("credited_document_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  issuedAt: ts("issued_at"),
});

export const documentLine = pgTable("document_line", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull(),
  quantityMilli: bigint("quantity_milli", { mode: "number" }).notNull(),
  unitPriceCents: cents("unit_price_cents").notNull(),
  discountCents: cents("discount_cents").notNull().default(0),
  supplyKind: text("supply_kind").$type<"goods" | "services">().notNull(),
  vatRate: integer("vat_rate").notNull(),
  vatCategory: text("vat_category").$type<"S" | "E" | "AE" | "O" | "Z">(),
  appliedVatRate: integer("applied_vat_rate"),
  netCents: cents("net_cents").notNull().default(0),
});

export const payment = pgTable("payment", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  amountCents: cents("amount_cents").notNull(),
  paidOn: day("paid_on").notNull(),
  method: text("method").$type<"transfer" | "cash" | "card" | "other">().notNull().default("transfer"),
  note: text("note"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const delivery = pgTable("delivery", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  channel: text("channel").$type<"peppol" | "email" | "accountable_copy" | "manual">().notNull(),
  recipient: text("recipient"),
  status: text("status").$type<"sent" | "failed" | "manual">().notNull(),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const documentFile = pgTable(
  "document_file",
  {
    documentId: uuid("document_id").notNull(),
    kind: text("kind").$type<"pdf" | "ubl">().notNull(),
    contentEnc: bytea("content_enc").notNull(),
    sha256: bytea("sha256").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.kind] })],
);

// ---------------------------------------------------------------------------
// Stock (0002_stock.sql)
// ---------------------------------------------------------------------------

export const title = pgTable("title", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  isbn: text("isbn"),
  format: text("format"),
  webshopSlug: text("webshop_slug"),
  retailPriceCents: cents("retail_price_cents").notNull(),
  costPriceCents: cents("cost_price_cents"),
  lowStockThreshold: integer("low_stock_threshold"),
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type LocationKind = "home" | "store" | "other";

export const location = pgTable("location", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").$type<LocationKind>().notNull(),
  name: text("name").notNull(),
  clientId: uuid("client_id"),
  commissionBp: integer("commission_bp"),
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type MovementReason = "opening" | "received" | "moved" | "returned" | "sold" | "gift" | "damaged" | "count_correction";

export const stockMovement = pgTable("stock_movement", {
  id: uuid("id").primaryKey().defaultRandom(),
  batchId: uuid("batch_id").notNull(),
  titleId: uuid("title_id").notNull(),
  fromLocationId: uuid("from_location_id"),
  toLocationId: uuid("to_location_id"),
  quantity: integer("quantity").notNull(),
  reason: text("reason").$type<MovementReason>().notNull(),
  movementDate: day("movement_date").notNull(),
  unitPriceCents: cents("unit_price_cents"),
  note: text("note"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const saleInvoice = pgTable("sale_invoice", {
  movementId: uuid("movement_id").primaryKey(),
  documentId: uuid("document_id").notNull(),
});
