// Stock: titles, locations and movements. The count per title and location is
// always the sum of its movements; nothing overwrites a number. Store sales can
// be turned into a draft invoice, and are then linked to it.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { client, document, location, saleInvoice, stockMovement, title, type LocationKind, type MovementReason } from "./schema";
import { db, type DbOrTx, type Tx } from "./db.server";
import { audit } from "./audit.server";
import { createDraft, displayStatus, listDocuments, saveDraft } from "./invoices.server";
import { getBusiness } from "./business.server";
import { getClient } from "./clients.server";
import { normaliseIsbn13 } from "~/lib/identifiers";
import { parseEuroToCents, roundHalfAwayFromZero } from "~/lib/money";
import { isIsoDate, todayInBrussels } from "~/lib/dates";
import { stockDocText } from "~/i18n/doc-text";
import { bpToPercentString, parseCopies, parsePercentToBp, storeUnitPrice } from "~/lib/stock";

export { bpToPercentString, parseCopies, parsePercentToBp, storeUnitPrice };

export type TitleRow = typeof title.$inferSelect;
export type LocationRow = typeof location.$inferSelect;
export type MovementRow = typeof stockMovement.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (s: string | null | undefined): s is string => !!s && UUID.test(s);

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

const COVERS = path.resolve(process.cwd(), "public", "covers");
const BUILD_COVERS = path.resolve(process.cwd(), "build", "client", "covers");

export function coverUrl(slug: string | null): string | null {
  if (!slug || !/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const file = `${slug}.jpg`;
  return existsSync(path.join(COVERS, file)) || existsSync(path.join(BUILD_COVERS, file)) ? `/covers/${file}` : null;
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

const optionalCents = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v?.trim()) return null;
    const c = parseEuroToCents(v);
    if (c === null || c < 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return c;
  });

export const titleSchema = z.object({
  name: z.string().trim().min(1, "required").max(200),
  isbn: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v?.trim()) return null;
      const n = normaliseIsbn13(v);
      if (!n) ctx.addIssue({ code: "custom", message: "invalid_isbn" });
      return n;
    }),
  format: z.string().trim().max(100).optional().transform((v) => (v ? v : null)),
  webshopSlug: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || /^[a-z0-9-]{1,80}$/.test(v), "invalid_slug"),
  retailPrice: z.string().transform((v, ctx) => {
    const c = parseEuroToCents(v);
    if (c === null || c < 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return c ?? 0;
  }),
  costPrice: optionalCents,
  lowStockThreshold: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v?.trim()) return null;
      const n = parseCopies(v);
      if (n === null) ctx.addIssue({ code: "custom", message: "invalid_copies" });
      return n;
    }),
});
export type TitleInput = z.infer<typeof titleSchema>;

function titleValues(input: TitleInput) {
  return {
    name: input.name,
    isbn: input.isbn,
    format: input.format,
    webshopSlug: input.webshopSlug,
    retailPriceCents: input.retailPrice,
    costPriceCents: input.costPrice,
    lowStockThreshold: input.lowStockThreshold,
  };
}

export async function createTitle(tx: DbOrTx, input: TitleInput) {
  const [row] = await tx.insert(title).values(titleValues(input)).returning({ id: title.id });
  return row!.id;
}

export async function updateTitle(tx: DbOrTx, id: string, input: TitleInput) {
  await tx.update(title).set({ ...titleValues(input), updatedAt: new Date() }).where(eq(title.id, id));
}

export async function setTitleArchived(tx: DbOrTx, id: string, archived: boolean) {
  await tx.update(title).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(title.id, id));
}

export async function getTitle(id: string, tx: DbOrTx = db): Promise<TitleRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx.select().from(title).where(eq(title.id, id));
  return row ?? null;
}

export async function slugTaken(slug: string, exceptId?: string) {
  const rows = await db.select({ id: title.id }).from(title).where(eq(title.webshopSlug, slug));
  return rows.some((r) => r.id !== exceptId);
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export async function listLocations(opts: { includeArchived?: boolean } = {}) {
  const rows = await db
    .select({ loc: location, clientName: client.name })
    .from(location)
    .leftJoin(client, eq(client.id, location.clientId))
    .where(opts.includeArchived ? undefined : isNull(location.archivedAt))
    .orderBy(sql`case ${location.kind} when 'home' then 0 when 'store' then 1 else 2 end`, asc(location.name));
  return rows.map((r) => ({ ...r.loc, clientName: r.clientName }));
}

export async function getLocation(id: string, tx: DbOrTx = db): Promise<LocationRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx.select().from(location).where(eq(location.id, id));
  return row ?? null;
}

export async function homeLocation(tx: DbOrTx = db): Promise<LocationRow> {
  const [row] = await tx.select().from(location).where(eq(location.kind, "home"));
  if (!row) throw new Error("home location missing; run the migrations");
  return row;
}

export const storeSchema = z.object({
  clientId: z.string().regex(UUID, "client_required"),
  name: z.string().trim().min(1, "required").max(200),
  commission: z.string().transform((v, ctx) => {
    const bp = parsePercentToBp(v);
    if (bp === null) ctx.addIssue({ code: "custom", message: "invalid_percent" });
    return bp ?? 0;
  }),
});

export const otherLocationSchema = z.object({
  name: z.string().trim().min(1, "required").max(200),
});

export async function createLocation(
  tx: DbOrTx,
  input: { kind: Exclude<LocationKind, "home">; name: string; clientId?: string | null; commissionBp?: number | null },
) {
  if (input.kind === "store") {
    const c = input.clientId ? await getClient(input.clientId, tx) : null;
    if (!c || c.archivedAt || c.kind !== "company") return null;
  }
  const [row] = await tx
    .insert(location)
    .values({
      kind: input.kind,
      name: input.name,
      clientId: input.kind === "store" ? input.clientId! : null,
      commissionBp: input.kind === "store" ? (input.commissionBp ?? 0) : null,
    })
    .returning({ id: location.id });
  return row!.id;
}

export async function updateLocation(tx: DbOrTx, loc: LocationRow, input: { name: string; clientId?: string; commissionBp?: number }) {
  const set: Partial<typeof location.$inferInsert> = { name: input.name, updatedAt: new Date() };
  if (loc.kind === "store") {
    if (input.clientId && input.clientId !== loc.clientId) {
      const c = await getClient(input.clientId, tx);
      if (!c || c.archivedAt || c.kind !== "company") return false;
      set.clientId = input.clientId;
    }
    if (input.commissionBp !== undefined) set.commissionBp = input.commissionBp;
  }
  await tx.update(location).set(set).where(eq(location.id, loc.id));
  return true;
}

export async function setLocationArchived(tx: DbOrTx, loc: LocationRow, archived: boolean) {
  if (loc.kind === "home") return false;
  if (archived) {
    const held = (await balances(tx, { locationId: loc.id })).reduce((a, b) => a + b.quantity, 0);
    if (held !== 0) return false;
  }
  await tx.update(location).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(location.id, loc.id));
  return true;
}

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

/** Copies per title per location, from the movements. Zero rows are left out. */
export async function balances(tx: DbOrTx = db, filter: { titleIds?: string[]; locationId?: string } = {}) {
  const titleFilter = filter.titleIds?.length ? sql`and title_id in (${sql.join(filter.titleIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  const locFilter = filter.locationId ? sql`and loc = ${filter.locationId}::uuid` : sql``;
  const rows = await tx.execute<{ title_id: string; loc: string; qty: string }>(sql`
    select title_id, loc, sum(delta)::text as qty from (
      select title_id, to_location_id as loc, quantity as delta from stock_movement where to_location_id is not null
      union all
      select title_id, from_location_id as loc, -quantity as delta from stock_movement where from_location_id is not null
    ) m
    where true ${titleFilter} ${locFilter}
    group by title_id, loc
    having sum(delta) <> 0`);
  return Array.from(rows).map((r) => ({ titleId: r.title_id, locationId: r.loc, quantity: Number(r.qty) }));
}

async function soldTotals(tx: DbOrTx = db) {
  const rows = await tx
    .select({ titleId: stockMovement.titleId, sold: sql<string>`sum(${stockMovement.quantity})` })
    .from(stockMovement)
    .where(eq(stockMovement.reason, "sold"))
    .groupBy(stockMovement.titleId);
  return new Map(rows.map((r) => [r.titleId, Number(r.sold)]));
}

export async function stockOverview() {
  const [titles, locs, bal, sold] = await Promise.all([
    db.select().from(title).orderBy(asc(title.archivedAt), asc(title.name)),
    listLocations({ includeArchived: true }),
    balances(),
    soldTotals(),
  ]);
  const home = locs.find((l) => l.kind === "home")!;
  const locById = new Map(locs.map((l) => [l.id, l]));
  const cards = titles.map((t) => {
    const perLocation = bal
      .filter((b) => b.titleId === t.id)
      .map((b) => ({ ...b, location: locById.get(b.locationId)! }))
      .sort((a, b) => (a.location.kind === "home" ? -1 : b.location.kind === "home" ? 1 : b.quantity - a.quantity));
    const atHome = perLocation.find((p) => p.locationId === home.id)?.quantity ?? 0;
    const total = perLocation.reduce((a, p) => a + p.quantity, 0);
    const low = t.lowStockThreshold !== null && !t.archivedAt && atHome < t.lowStockThreshold;
    return {
      ...t,
      cover: coverUrl(t.webshopSlug),
      perLocation: perLocation.map((p) => ({ locationId: p.locationId, name: p.location.name, kind: p.location.kind, quantity: p.quantity })),
      atHome,
      total,
      sold: sold.get(t.id) ?? 0,
      low,
    };
  });
  return { titles: cards, home };
}

export async function lowStockTitles() {
  const { titles } = await stockOverview();
  return titles.filter((t) => t.low).map((t) => ({ id: t.id, name: t.name, atHome: t.atHome, threshold: t.lowStockThreshold! }));
}

export async function titleHistory(titleId: string, locationId?: string | null) {
  const where = locationId
    ? and(eq(stockMovement.titleId, titleId), or(eq(stockMovement.fromLocationId, locationId), eq(stockMovement.toLocationId, locationId)))
    : eq(stockMovement.titleId, titleId);
  const rows = await db
    .select({ m: stockMovement, documentId: saleInvoice.documentId, documentNumber: document.number, documentStatus: document.status })
    .from(stockMovement)
    .leftJoin(saleInvoice, eq(saleInvoice.movementId, stockMovement.id))
    .leftJoin(document, eq(document.id, saleInvoice.documentId))
    .where(where)
    .orderBy(desc(stockMovement.movementDate), desc(stockMovement.createdAt))
    .limit(500);
  return rows.map((r) => ({ ...r.m, documentId: r.documentId, documentNumber: r.documentNumber, documentStatus: r.documentStatus }));
}

// ---------------------------------------------------------------------------
// Recording movements
// ---------------------------------------------------------------------------

export type MovementItem = { titleId: string; quantity: number };

export type MovementProblem =
  | { code: "no_items" }
  | { code: "bad_location" }
  | { code: "bad_title"; titleId: string }
  | { code: "not_enough"; titleId: string; available: number };

const SHAPES: Record<Exclude<MovementReason, "count_correction">, { from: boolean; to: boolean }> = {
  opening: { from: false, to: true },
  received: { from: false, to: true },
  moved: { from: true, to: true },
  returned: { from: true, to: true },
  sold: { from: true, to: false },
  gift: { from: true, to: false },
  damaged: { from: true, to: false },
};

export const MOVEMENT_REASONS = Object.keys(SHAPES) as Exclude<MovementReason, "count_correction">[];

export function movementShape(reason: Exclude<MovementReason, "count_correction">) {
  return SHAPES[reason];
}

/** Locks the titles (in a fixed order, so two requests can't deadlock) and returns them. */
async function lockTitles(tx: Tx, ids: string[]) {
  const sorted = [...new Set(ids)].sort();
  if (!sorted.length) return [];
  return tx.select().from(title).where(inArray(title.id, sorted)).orderBy(asc(title.id)).for("update");
}

export async function recordMovements(
  tx: Tx,
  input: {
    reason: Exclude<MovementReason, "count_correction">;
    date: string;
    fromId: string | null;
    toId: string | null;
    note: string | null;
    items: MovementItem[];
  },
  ip: string | null,
): Promise<{ ok: true; batchId: string; movementIds: string[] } | { ok: false; problem: MovementProblem }> {
  const shape = SHAPES[input.reason];
  const items = input.items.filter((i) => i.quantity > 0);
  if (!items.length) return { ok: false, problem: { code: "no_items" } };
  if (!isIsoDate(input.date)) return { ok: false, problem: { code: "bad_location" } };
  if (shape.from !== !!input.fromId || shape.to !== !!input.toId || (input.fromId && input.fromId === input.toId)) {
    return { ok: false, problem: { code: "bad_location" } };
  }
  for (const id of [input.fromId, input.toId]) {
    if (!id) continue;
    const loc = await getLocation(id, tx);
    if (!loc || loc.archivedAt) return { ok: false, problem: { code: "bad_location" } };
  }
  const titles = await lockTitles(tx, items.map((i) => i.titleId));
  const byId = new Map(titles.map((t) => [t.id, t]));
  for (const i of items) {
    const t = byId.get(i.titleId);
    if (!t || (t.archivedAt && shape.to && !shape.from)) return { ok: false, problem: { code: "bad_title", titleId: i.titleId } };
  }
  // Merge duplicate rows for the same title.
  const merged = new Map<string, number>();
  for (const i of items) merged.set(i.titleId, (merged.get(i.titleId) ?? 0) + i.quantity);

  if (input.fromId) {
    const bal = await balances(tx, { titleIds: [...merged.keys()], locationId: input.fromId });
    for (const [titleId, qty] of merged) {
      const available = bal.find((b) => b.titleId === titleId)?.quantity ?? 0;
      if (qty > available) return { ok: false, problem: { code: "not_enough", titleId, available } };
    }
  }

  const batchId = randomUUID();
  const rows = await tx
    .insert(stockMovement)
    .values(
      [...merged].map(([titleId, quantity]) => ({
        batchId,
        titleId,
        fromLocationId: input.fromId,
        toLocationId: input.toId,
        quantity,
        reason: input.reason,
        movementDate: input.date,
        unitPriceCents: input.reason === "sold" ? byId.get(titleId)!.retailPriceCents : null,
        note: input.note,
      })),
    )
    .returning({ id: stockMovement.id });
  await audit(tx, {
    action: `stock.${input.reason}`,
    entity: "stock_batch",
    entityId: batchId,
    ip,
    summary: { titles: merged.size, copies: [...merged.values()].reduce((a, b) => a + b, 0) },
  });
  return { ok: true, batchId, movementIds: rows.map((r) => r.id) };
}

/** Stock count: records the difference between what's counted and what Nisaba expected. */
export async function recordCount(
  tx: Tx,
  input: { locationId: string; date: string; note: string | null; counts: Map<string, number> },
  ip: string | null,
): Promise<{ ok: true; corrections: number } | { ok: false; problem: MovementProblem }> {
  const loc = await getLocation(input.locationId, tx);
  if (!loc || loc.archivedAt || !isIsoDate(input.date)) return { ok: false, problem: { code: "bad_location" } };
  const titles = await lockTitles(tx, [...input.counts.keys()]);
  if (titles.length !== input.counts.size) return { ok: false, problem: { code: "bad_title", titleId: "" } };
  const bal = await balances(tx, { titleIds: titles.map((t) => t.id), locationId: loc.id });
  const batchId = randomUUID();
  const values: (typeof stockMovement.$inferInsert)[] = [];
  for (const t of titles) {
    const expected = bal.find((b) => b.titleId === t.id)?.quantity ?? 0;
    const counted = input.counts.get(t.id)!;
    const diff = counted - expected;
    if (diff === 0) continue;
    values.push({
      batchId,
      titleId: t.id,
      fromLocationId: diff < 0 ? loc.id : null,
      toLocationId: diff > 0 ? loc.id : null,
      quantity: Math.abs(diff),
      reason: "count_correction",
      movementDate: input.date,
      note: input.note,
    });
  }
  if (values.length) {
    await tx.insert(stockMovement).values(values);
    await audit(tx, { action: "stock.count", entity: "location", entityId: loc.id, ip, summary: { corrections: values.length } });
  }
  return { ok: true, corrections: values.length };
}

// ---------------------------------------------------------------------------
// Stores and consignment
// ---------------------------------------------------------------------------

async function uninvoicedSales(tx: DbOrTx, locationId: string) {
  return tx
    .select({ m: stockMovement })
    .from(stockMovement)
    .leftJoin(saleInvoice, eq(saleInvoice.movementId, stockMovement.id))
    .where(and(eq(stockMovement.fromLocationId, locationId), eq(stockMovement.reason, "sold"), isNull(saleInvoice.movementId)))
    .orderBy(asc(stockMovement.movementDate))
    .then((rows) => rows.map((r) => r.m));
}

export async function listStores() {
  const locs = (await listLocations()).filter((l) => l.kind === "store");
  if (!locs.length) return [];
  const [bal, pending] = await Promise.all([
    balances(),
    db
      .select({ loc: stockMovement.fromLocationId, qty: sql<string>`sum(${stockMovement.quantity})` })
      .from(stockMovement)
      .leftJoin(saleInvoice, eq(saleInvoice.movementId, stockMovement.id))
      .where(and(eq(stockMovement.reason, "sold"), isNull(saleInvoice.movementId)))
      .groupBy(stockMovement.fromLocationId),
  ]);
  const pendingBy = new Map(pending.map((p) => [p.loc, Number(p.qty)]));
  return locs.map((l) => ({
    ...l,
    held: bal.filter((b) => b.locationId === l.id).reduce((a, b) => a + b.quantity, 0),
    toInvoice: pendingBy.get(l.id) ?? 0,
  }));
}

export async function getStore(id: string) {
  const loc = await getLocation(id);
  if (!loc || loc.kind !== "store") return null;
  const [theClient, bal, titles, pending, docs] = await Promise.all([
    getClient(loc.clientId!),
    balances(db, { locationId: loc.id }),
    db.select().from(title),
    uninvoicedSales(db, loc.id),
    listDocuments(),
  ]);
  const titleById = new Map(titles.map((t) => [t.id, t]));
  const held = bal
    .map((b) => ({ titleId: b.titleId, name: titleById.get(b.titleId)?.name ?? "", cover: coverUrl(titleById.get(b.titleId)?.webshopSlug ?? null), quantity: b.quantity }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const pendingByTitle = new Map<string, number>();
  for (const m of pending) pendingByTitle.set(m.titleId, (pendingByTitle.get(m.titleId) ?? 0) + m.quantity);
  const toInvoice = [...pendingByTitle].map(([titleId, quantity]) => {
    const t = titleById.get(titleId)!;
    return { titleId, name: t.name, quantity, retailCents: t.retailPriceCents, unitCents: storeUnitPrice(t.retailPriceCents, loc.commissionBp ?? 0) };
  });
  return {
    location: loc,
    client: theClient,
    held,
    toInvoice,
    toInvoiceCopies: pending.reduce((a, m) => a + m.quantity, 0),
    toInvoiceCents: toInvoice.reduce((a, l) => a + l.unitCents * l.quantity, 0),
    documents: docs
      .filter((d) => d.clientId === loc.clientId)
      .slice(0, 20)
      .map((d) => ({ ...d, display: displayStatus(d, d.paidCents, d.creditedCents) })),
  };
}

export type StoreDetail = NonNullable<Awaited<ReturnType<typeof getStore>>>;

/**
 * Makes a draft invoice for sold copies and links them to it. Lines are grouped
 * per title and retail price; each line's price is retail minus the store's
 * commission. With `movementIds`, only those sales (an outright sale).
 */
export async function invoiceSales(
  tx: Tx,
  locationId: string,
  ip: string | null,
  opts: { movementIds?: string[]; outright?: boolean; storeId?: string } = {},
): Promise<{ ok: true; documentId: string } | { ok: false; problem: "nothing_to_invoice" | "not_a_store" }> {
  const storeId = opts.storeId ?? locationId;
  const store = await getLocation(storeId, tx);
  if (!store || store.kind !== "store" || !store.clientId) return { ok: false, problem: "not_a_store" };
  let sales = await uninvoicedSales(tx, locationId);
  if (opts.movementIds) sales = sales.filter((m) => opts.movementIds!.includes(m.id));
  if (!sales.length) return { ok: false, problem: "nothing_to_invoice" };

  const theClient = await getClient(store.clientId, tx);
  if (!theClient || theClient.archivedAt) return { ok: false, problem: "not_a_store" };
  const business = await getBusiness(tx);
  const lang = theClient.language;
  const text = stockDocText(lang);
  const pct = bpToPercentString(store.commissionBp ?? 0, lang);
  const titles = await tx.select().from(title).where(inArray(title.id, [...new Set(sales.map((s) => s.titleId))]));
  const titleById = new Map(titles.map((t) => [t.id, t]));

  const groups = new Map<string, { titleId: string; retail: number; quantity: number }>();
  for (const s of sales) {
    const retail = s.unitPriceCents ?? titleById.get(s.titleId)!.retailPriceCents;
    const key = `${s.titleId}:${retail}`;
    const g = groups.get(key) ?? { titleId: s.titleId, retail, quantity: 0 };
    g.quantity += s.quantity;
    groups.set(key, g);
  }
  const lines = [...groups.values()]
    .sort((a, b) => titleById.get(a.titleId)!.name.localeCompare(titleById.get(b.titleId)!.name))
    .map((g) => {
      const name = titleById.get(g.titleId)!.name;
      const gross = storeUnitPrice(g.retail, store.commissionBp ?? 0);
      // Retail prices include 6% VAT. Under the exemption there is no VAT, so the
      // store pays the gross amount; when charging VAT the line is net of it.
      const unit = business?.vatRegime === "standard" ? roundHalfAwayFromZero((gross * 100) / 106) : gross;
      return {
        description: opts.outright ? text.outrightLine(name, g.retail, pct) : text.consignmentLine(name, g.retail, pct),
        quantity: g.quantity * 1000,
        unitPrice: unit,
        discount: 0,
        supplyKind: "goods" as const,
        vatRate: 6,
      };
    });

  const documentId = await createDraft(tx, theClient.id);
  if (!documentId) return { ok: false, problem: "not_a_store" };
  const lastDate = sales.reduce((a, s) => (s.movementDate > a ? s.movementDate : a), sales[0]!.movementDate);
  await saveDraft(tx, documentId, {
    clientId: theClient.id,
    language: lang,
    supplyDate: lastDate,
    buyerReference: null,
    publicNote: opts.outright ? text.outrightNote(store.name) : text.consignmentNote(store.name, lastDate),
    lines,
  });
  await tx.insert(saleInvoice).values(sales.map((s) => ({ movementId: s.id, documentId })));
  await audit(tx, {
    action: "invoice.draft_created",
    entity: "document",
    entityId: documentId,
    ip,
    summary: { from: opts.outright ? "outright_sale" : "consignment", copies: sales.reduce((a, s) => a + s.quantity, 0) },
  });
  return { ok: true, documentId };
}

/** Outright sale to a store: copies leave home as sold and the invoice is drafted at once. */
export async function sellOutright(tx: Tx, storeId: string, date: string, items: MovementItem[], ip: string | null) {
  const store = await getLocation(storeId, tx);
  if (!store || store.kind !== "store") return { ok: false as const, problem: { code: "bad_location" } as MovementProblem };
  const home = await homeLocation(tx);
  const moved = await recordMovements(tx, { reason: "sold", date, fromId: home.id, toId: null, note: store.name, items }, ip);
  if (!moved.ok) return moved;
  const inv = await invoiceSales(tx, home.id, ip, { movementIds: moved.movementIds, outright: true, storeId });
  if (!inv.ok) throw new Error(`outright sale could not be invoiced: ${inv.problem}`);
  return { ok: true as const, documentId: inv.documentId };
}

/** Sales on an invoice, for the invoice page. */
export async function salesForDocument(documentId: string) {
  return db
    .select({ titleName: title.name, quantity: stockMovement.quantity, locationName: location.name, locationKind: location.kind, date: stockMovement.movementDate })
    .from(saleInvoice)
    .innerJoin(stockMovement, eq(stockMovement.id, saleInvoice.movementId))
    .innerJoin(title, eq(title.id, stockMovement.titleId))
    .innerJoin(location, eq(location.id, stockMovement.fromLocationId))
    .where(eq(saleInvoice.documentId, documentId));
}

export function today() {
  return todayInBrussels();
}
