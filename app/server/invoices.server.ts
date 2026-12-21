// Invoices and credit notes: drafts, the checks before issue, gapless numbering,
// locking, payments, and the stored PDF + UBL files.
import { z } from "zod";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { client, delivery, document, documentFile, documentLine, numberSequence, payment } from "./schema";
import { db, type DbOrTx, type Tx } from "./db.server";
import { audit } from "./audit.server";
import { decryptBytes, encryptBytes, sha256 } from "./crypto.server";
import { getBusiness, sellerSnapshot, type Business } from "./business.server";
import { clientSnapshot, getClient, type Client } from "./clients.server";
import { renderDocumentPdf } from "./pdf.server";
import { buildUbl } from "./ubl.server";
import { computeTotals } from "~/lib/totals";
import { decideLineVat, type VatCategory } from "~/lib/vat-rules";
import { parseEuroToCents, parseQuantityToMilli } from "~/lib/money";
import { addDays, isIsoDate, todayInBrussels } from "~/lib/dates";
import { structuredRefForInvoice } from "~/lib/structured-ref";

export type DocType = "invoice" | "credit_note";
export type DocumentRow = typeof document.$inferSelect;
export type LineRow = typeof documentLine.$inferSelect;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listDocuments() {
  const rows = await db
    .select({ doc: document, clientName: client.name })
    .from(document)
    .innerJoin(client, eq(client.id, document.clientId))
    .orderBy(desc(document.createdAt))
    .limit(500);
  const ids = rows.map((r) => r.doc.id);
  const paid = await paidByDocument(ids);
  const credited = await creditedByDocument(ids);
  return rows.map((r) => ({
    ...r.doc,
    clientName: r.doc.clientSnapshot?.name ?? r.clientName,
    paidCents: paid.get(r.doc.id) ?? 0,
    creditedCents: credited.get(r.doc.id) ?? 0,
  }));
}

async function paidByDocument(ids: string[]) {
  const map = new Map<string, number>();
  if (!ids.length) return map;
  const rows = await db
    .select({ id: payment.documentId, sum: sql<string>`sum(${payment.amountCents})` })
    .from(payment)
    .where(inArray(payment.documentId, ids))
    .groupBy(payment.documentId);
  for (const r of rows) map.set(r.id, Number(r.sum));
  return map;
}

async function creditedByDocument(ids: string[]) {
  const map = new Map<string, number>();
  if (!ids.length) return map;
  const rows = await db
    .select({ id: document.creditedDocumentId, sum: sql<string>`sum(${document.totalCents})` })
    .from(document)
    .where(and(inArray(document.creditedDocumentId, ids), sql`${document.status} <> 'draft'`))
    .groupBy(document.creditedDocumentId);
  for (const r of rows) if (r.id) map.set(r.id, Number(r.sum));
  return map;
}

export async function getDocument(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [doc] = await db.select().from(document).where(eq(document.id, id));
  if (!doc) return null;
  const [lines, payments, deliveries, files, theClient] = await Promise.all([
    db.select().from(documentLine).where(eq(documentLine.documentId, id)).orderBy(asc(documentLine.position)),
    db.select().from(payment).where(eq(payment.documentId, id)).orderBy(asc(payment.createdAt)),
    db.select().from(delivery).where(eq(delivery.documentId, id)).orderBy(desc(delivery.createdAt)),
    db.select({ kind: documentFile.kind }).from(documentFile).where(eq(documentFile.documentId, id)),
    getClient(doc.clientId),
  ]);
  const credited = (await creditedByDocument([id])).get(id) ?? 0;
  const credits = await db
    .select({ id: document.id, number: document.number, status: document.status })
    .from(document)
    .where(eq(document.creditedDocumentId, id));
  const original = doc.creditedDocumentId
    ? (await db.select({ id: document.id, number: document.number, issueDate: document.issueDate }).from(document).where(eq(document.id, doc.creditedDocumentId)))[0] ?? null
    : null;
  const paidCents = payments.reduce((a, p) => a + p.amountCents, 0);
  return { doc, lines, payments, deliveries, files: files.map((f) => f.kind), client: theClient, paidCents, creditedCents: credited, credits, original };
}

export type DocumentDetail = NonNullable<Awaited<ReturnType<typeof getDocument>>>;

export type DisplayStatus = "draft" | "open" | "overdue" | "partly_paid" | "paid" | "credited";

export function displayStatus(
  d: Pick<DocumentRow, "status" | "dueDate" | "totalCents" | "docType">,
  paidCents: number,
  creditedCents: number,
  today = todayInBrussels(),
): DisplayStatus {
  if (d.status === "draft") return "draft";
  if (d.docType === "credit_note") return d.status === "paid" ? "paid" : "open";
  if (creditedCents >= d.totalCents && d.totalCents > 0) return "credited";
  if (d.status === "paid" || paidCents + creditedCents >= d.totalCents) return "paid";
  if (paidCents > 0) return "partly_paid";
  if (d.dueDate && d.dueDate < today) return "overdue";
  return "open";
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export async function createDraft(tx: DbOrTx, clientId: string, docType: DocType = "invoice") {
  const c = await getClient(clientId, tx);
  if (!c || c.archivedAt) return null;
  const [row] = await tx
    .insert(document)
    .values({ docType, clientId, language: c.language })
    .returning({ id: document.id });
  return row!.id;
}

const lineSchema = z.object({
  description: z.string().trim().min(1, "required").max(500),
  quantity: z.string().transform((v, ctx) => {
    const m = parseQuantityToMilli(v);
    if (m === null) ctx.addIssue({ code: "custom", message: "invalid_quantity" });
    return m ?? 0;
  }),
  unitPrice: z.string().transform((v, ctx) => {
    const c = parseEuroToCents(v);
    if (c === null || c < 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return c ?? 0;
  }),
  discount: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v?.trim()) return 0;
      const c = parseEuroToCents(v);
      if (c === null || c < 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
      return c ?? 0;
    }),
  supplyKind: z.enum(["goods", "services"]),
  vatRate: z.coerce.number().refine((v) => [0, 6, 12, 21].includes(v), "invalid_rate"),
});

export const draftSchema = z.object({
  clientId: z.string().regex(/^[0-9a-f-]{36}$/),
  language: z.enum(["nl", "en"]),
  supplyDate: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isIsoDate(v), "invalid_date"),
  buyerReference: z.string().trim().max(100).optional().transform((v) => (v ? v : null)),
  publicNote: z.string().trim().max(1000).optional().transform((v) => (v ? v : null)),
  lines: z.array(lineSchema).max(100),
});

export type DraftInput = z.infer<typeof draftSchema>;

/** Reads "lines[0][description]" style form fields into an array. */
export function linesFromForm(form: FormData) {
  const lines: Record<number, Record<string, string>> = {};
  for (const [key, value] of form.entries()) {
    const m = /^lines\[(\d{1,3})\]\[(\w+)\]$/.exec(key);
    if (!m || typeof value !== "string") continue;
    const i = Number(m[1]);
    (lines[i] ??= {})[m[2]!] = value;
  }
  return Object.keys(lines)
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => lines[i]!)
    // Ignore completely empty rows (e.g. the "add line" row).
    .filter((l) => (l.description ?? "").trim() || (l.unitPrice ?? "").trim());
}

export async function saveDraft(tx: Tx, id: string, input: DraftInput) {
  const [doc] = await tx.select().from(document).where(eq(document.id, id)).for("update");
  if (!doc || doc.status !== "draft") return false;
  const c = await getClient(input.clientId, tx);
  if (!c) return false;
  const business = await getBusiness(tx);
  const preview = previewTotals(business, c, input.lines);
  await tx.delete(documentLine).where(eq(documentLine.documentId, id));
  if (input.lines.length) {
    await tx.insert(documentLine).values(
      input.lines.map((l, i) => ({
        documentId: id,
        position: i + 1,
        description: l.description,
        quantityMilli: l.quantity,
        unitPriceCents: l.unitPrice,
        discountCents: l.discount,
        supplyKind: l.supplyKind,
        vatRate: l.vatRate,
        netCents: preview.lineNets[i] ?? 0,
      })),
    );
  }
  await tx
    .update(document)
    .set({
      clientId: input.clientId,
      language: input.language,
      supplyDate: input.supplyDate,
      buyerReference: input.buyerReference,
      publicNote: input.publicNote,
      subtotalCents: preview.subtotalCents,
      vatCents: preview.vatCents,
      totalCents: preview.totalCents,
      updatedAt: new Date(),
    })
    .where(eq(document.id, id));
  return true;
}

/** Totals as they would be if issued today. Unsupported VAT cases count as 0% for the preview. */
export function previewTotals(
  business: Business | null,
  c: Client,
  lines: { quantity: number; unitPrice: number; discount: number; supplyKind: "goods" | "services"; vatRate: number }[],
) {
  const regime = business?.vatRegime ?? "exempt_small";
  return computeTotals(
    lines.map((l) => {
      const d = decideLineVat(regime, c, l.supplyKind, l.vatRate);
      return {
        quantityMilli: l.quantity,
        unitPriceCents: l.unitPrice,
        discountCents: l.discount,
        category: d.ok ? d.treatment.category : ("E" as VatCategory),
        rate: d.ok ? d.treatment.rate : 0,
      };
    }),
  );
}

export async function deleteDraft(tx: DbOrTx, id: string) {
  const rows = await tx
    .delete(document)
    .where(and(eq(document.id, id), eq(document.status, "draft")))
    .returning({ id: document.id });
  return rows.length === 1;
}

// ---------------------------------------------------------------------------
// Checks before issue
// ---------------------------------------------------------------------------

export type IssueProblem =
  | "no_business_profile"
  | "no_lines"
  | "zero_total"
  | "line_net_negative"
  | "client_archived"
  | "eu_business_needs_vat"
  | "eu_goods_unsupported"
  | "non_eu_goods_unsupported"
  | "credit_exceeds_invoice"
  | "credit_needs_issued_invoice";

export function checkForIssue(
  doc: DocumentRow,
  lines: LineRow[],
  business: Business | null,
  c: Client,
  opts: { originalOutstandingCents?: number | null } = {},
): IssueProblem[] {
  const problems = new Set<IssueProblem>();
  if (!business) problems.add("no_business_profile");
  if (c.archivedAt) problems.add("client_archived");
  if (!lines.length) problems.add("no_lines");
  const regime = business?.vatRegime ?? "exempt_small";
  for (const l of lines) {
    const d = decideLineVat(regime, c, l.supplyKind, l.vatRate);
    if (!d.ok) problems.add(d.reason);
    if (l.discountCents > Math.round((l.quantityMilli * l.unitPriceCents) / 1000)) problems.add("line_net_negative");
  }
  if (lines.length && doc.totalCents <= 0) problems.add("zero_total");
  if (doc.docType === "credit_note") {
    if (opts.originalOutstandingCents === null || opts.originalOutstandingCents === undefined) {
      problems.add("credit_needs_issued_invoice");
    } else if (doc.totalCents > opts.originalOutstandingCents) {
      problems.add("credit_exceeds_invoice");
    }
  }
  return [...problems];
}

// ---------------------------------------------------------------------------
// Issue: number, lock, files. One transaction, so a failure leaves no gap.
// ---------------------------------------------------------------------------

async function nextNumber(tx: Tx, docType: DocType, year: number): Promise<{ number: string; sequence: number }> {
  await tx
    .insert(numberSequence)
    .values({ docType, year, nextValue: 1 })
    .onConflictDoNothing();
  // The row lock serialises concurrent issues, so two invoices can never share a number.
  const [row] = await tx
    .update(numberSequence)
    .set({ nextValue: sql`${numberSequence.nextValue} + 1` })
    .where(and(eq(numberSequence.docType, docType), eq(numberSequence.year, year)))
    .returning({ taken: sql<number>`${numberSequence.nextValue} - 1` });
  const sequence = Number(row!.taken);
  const prefix = docType === "credit_note" ? "C" : "";
  return { number: `${prefix}${year}-${String(sequence).padStart(4, "0")}`, sequence };
}

/** The next number that would be used, for display in settings. */
export async function peekNextNumbers(year: number) {
  const rows = await db.select().from(numberSequence).where(eq(numberSequence.year, year));
  const get = (t: DocType) => rows.find((r) => r.docType === t)?.nextValue ?? 1;
  return { invoice: get("invoice"), credit_note: get("credit_note") };
}

/**
 * Lets her continue the numbering she used before (e.g. in Accountable).
 * Only moves forward, so a number can never be used twice.
 */
export async function setNextNumber(tx: Tx, docType: DocType, year: number, next: number) {
  const current = (await peekNextNumbers(year))[docType];
  if (!Number.isInteger(next) || next < current || next > 99999) return false;
  await tx
    .insert(numberSequence)
    .values({ docType, year, nextValue: next })
    .onConflictDoUpdate({ target: [numberSequence.docType, numberSequence.year], set: { nextValue: next } });
  return true;
}

async function outstandingFor(tx: DbOrTx, invoiceId: string, excludeCreditId?: string) {
  const [inv] = await tx.select().from(document).where(eq(document.id, invoiceId));
  if (!inv || inv.docType !== "invoice" || inv.status === "draft") return null;
  const [credited] = await tx
    .select({ sum: sql<string>`coalesce(sum(${document.totalCents}), 0)` })
    .from(document)
    .where(
      and(
        eq(document.creditedDocumentId, invoiceId),
        sql`${document.status} <> 'draft'`,
        excludeCreditId ? sql`${document.id} <> ${excludeCreditId}` : sql`true`,
      ),
    );
  return inv.totalCents - Number(credited?.sum ?? 0);
}

export type IssueResult = { ok: true; number: string } | { ok: false; problems: IssueProblem[] } | { ok: false; notFound: true };

export async function issueDocument(tx: Tx, id: string, ip: string | null, today = todayInBrussels()): Promise<IssueResult> {
  const [doc] = await tx.select().from(document).where(eq(document.id, id)).for("update");
  if (!doc || doc.status !== "draft") return { ok: false, notFound: true };
  const lines = await tx.select().from(documentLine).where(eq(documentLine.documentId, id)).orderBy(asc(documentLine.position));
  const business = await getBusiness(tx);
  const c = await getClient(doc.clientId, tx);
  if (!c) return { ok: false, notFound: true };

  // Recompute with today's VAT regime before checking, so the checks see final totals.
  const regime = business?.vatRegime ?? "exempt_small";
  const decisions = lines.map((l) => decideLineVat(regime, c, l.supplyKind, l.vatRate));
  const totals = computeTotals(
    lines.map((l, i) => {
      const d = decisions[i]!;
      return {
        quantityMilli: l.quantityMilli,
        unitPriceCents: l.unitPriceCents,
        discountCents: l.discountCents,
        category: d.ok ? d.treatment.category : "E",
        rate: d.ok ? d.treatment.rate : 0,
      };
    }),
  );
  const draftWithTotals = { ...doc, totalCents: totals.totalCents };
  const outstanding = doc.creditedDocumentId ? await outstandingFor(tx, doc.creditedDocumentId, doc.id) : undefined;
  const problems = checkForIssue(draftWithTotals, lines, business, c, { originalOutstandingCents: outstanding });
  if (problems.length || !business) return { ok: false, problems };

  const year = Number(today.slice(0, 4));
  const { number, sequence } = await nextNumber(tx, doc.docType, year);
  const terms = c.paymentTermsDays ?? business.paymentTermsDays;

  for (const [i, l] of lines.entries()) {
    const d = decisions[i]!;
    if (!d.ok) throw new Error("unreachable: checked above");
    await tx
      .update(documentLine)
      .set({ vatCategory: d.treatment.category, appliedVatRate: d.treatment.rate, netCents: totals.lineNets[i]! })
      .where(eq(documentLine.id, l.id));
  }

  const [issued] = await tx
    .update(document)
    .set({
      status: "issued",
      number,
      issueDate: today,
      supplyDate: doc.supplyDate ?? today,
      dueDate: addDays(today, terms),
      vatRegime: regime,
      structuredRef: structuredRefForInvoice(year, sequence, doc.docType === "credit_note" ? 2 : 1),
      clientSnapshot: clientSnapshot(c),
      sellerSnapshot: sellerSnapshot(business),
      subtotalCents: totals.subtotalCents,
      vatCents: totals.vatCents,
      totalCents: totals.totalCents,
      issuedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(document.id, id))
    .returning();

  const finalLines = await tx.select().from(documentLine).where(eq(documentLine.documentId, id)).orderBy(asc(documentLine.position));
  const original = doc.creditedDocumentId
    ? (await tx.select({ number: document.number, issueDate: document.issueDate }).from(document).where(eq(document.id, doc.creditedDocumentId)))[0]
    : undefined;
  const pdf = await renderDocumentPdf(issued!, finalLines, totals.groups, original ?? null);
  const ubl = buildUbl(issued!, finalLines, totals.groups, pdf, original ?? null);
  await storeFile(tx, id, "pdf", pdf);
  await storeFile(tx, id, "ubl", Buffer.from(ubl, "utf8"));

  await audit(tx, {
    action: doc.docType === "credit_note" ? "credit_note.issued" : "invoice.issued",
    entity: "document",
    entityId: id,
    ip,
    summary: { number, totalCents: totals.totalCents },
  });
  return { ok: true, number };
}

async function storeFile(tx: DbOrTx, documentId: string, kind: "pdf" | "ubl", content: Buffer) {
  await tx.insert(documentFile).values({
    documentId,
    kind,
    contentEnc: encryptBytes(content, `document_file.${kind}`),
    sha256: sha256(content),
  });
}

/** Returns a stored file after checking its hash, so a changed file is never served. */
export async function readFile(documentId: string, kind: "pdf" | "ubl"): Promise<Buffer | null> {
  const [row] = await db
    .select()
    .from(documentFile)
    .where(and(eq(documentFile.documentId, documentId), eq(documentFile.kind, kind)));
  if (!row) return null;
  const content = decryptBytes(row.contentEnc, `document_file.${kind}`);
  if (!sha256(content).equals(row.sha256)) throw new Error("stored file failed its integrity check");
  return content;
}

// ---------------------------------------------------------------------------
// Credit notes and payments
// ---------------------------------------------------------------------------

/** Starts a credit note pre-filled with the original invoice's lines. */
export async function createCreditNote(tx: Tx, invoiceId: string) {
  const [inv] = await tx.select().from(document).where(eq(document.id, invoiceId));
  if (!inv || inv.docType !== "invoice" || inv.status === "draft") return null;
  const lines = await tx.select().from(documentLine).where(eq(documentLine.documentId, invoiceId)).orderBy(asc(documentLine.position));
  const [cn] = await tx
    .insert(document)
    .values({
      docType: "credit_note",
      clientId: inv.clientId,
      language: inv.language,
      creditedDocumentId: inv.id,
      supplyDate: inv.supplyDate,
      buyerReference: inv.buyerReference,
      subtotalCents: inv.subtotalCents,
      vatCents: inv.vatCents,
      totalCents: inv.totalCents,
    })
    .returning({ id: document.id });
  if (lines.length) {
    await tx.insert(documentLine).values(
      lines.map((l) => ({
        documentId: cn!.id,
        position: l.position,
        description: l.description,
        quantityMilli: l.quantityMilli,
        unitPriceCents: l.unitPriceCents,
        discountCents: l.discountCents,
        supplyKind: l.supplyKind,
        vatRate: l.vatRate,
        netCents: l.netCents,
      })),
    );
  }
  return cn!.id;
}

export const paymentSchema = z.object({
  amount: z.string().transform((v, ctx) => {
    const c = parseEuroToCents(v);
    if (c === null || c <= 0) ctx.addIssue({ code: "custom", message: "invalid_amount" });
    return c ?? 0;
  }),
  paidOn: z.string().refine(isIsoDate, "invalid_date"),
  method: z.enum(["transfer", "cash", "card", "other"]),
  note: z.string().trim().max(300).optional().transform((v) => (v ? v : null)),
});

export async function recordPayment(tx: Tx, id: string, input: z.infer<typeof paymentSchema>, ip: string | null) {
  const [doc] = await tx.select().from(document).where(eq(document.id, id)).for("update");
  if (!doc || doc.status === "draft") return false;
  await tx.insert(payment).values({ documentId: id, amountCents: input.amount, paidOn: input.paidOn, method: input.method, note: input.note });
  const [sum] = await tx
    .select({ s: sql<string>`coalesce(sum(${payment.amountCents}), 0)` })
    .from(payment)
    .where(eq(payment.documentId, id));
  const credited = doc.docType === "invoice" ? (await creditedByDocument([id])).get(id) ?? 0 : 0;
  if (Number(sum?.s ?? 0) + credited >= doc.totalCents && doc.status !== "paid") {
    await tx.update(document).set({ status: "paid", updatedAt: new Date() }).where(eq(document.id, id));
  }
  await audit(tx, { action: "payment.recorded", entity: "document", entityId: id, ip, summary: { amountCents: input.amount } });
  return true;
}
