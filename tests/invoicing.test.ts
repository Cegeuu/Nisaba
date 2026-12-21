// Integration tests against a real PostgreSQL, connected as the app's own role.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, getDb } from "~/server/db.server";
import { auditEvent, document, documentLine, payment } from "~/server/schema";
import { businessSchema, saveBusiness, getBusiness } from "~/server/business.server";
import { clientSchema, createClient } from "~/server/clients.server";
import { createCreditNote, createDraft, draftSchema, getDocument, issueDocument, readFile, recordPayment, saveDraft, setNextNumber } from "~/server/invoices.server";
import { audit, verifyAuditChain } from "~/server/audit.server";
import { decryptField, encryptField } from "~/server/crypto.server";
import { isValidStructuredRef } from "~/lib/structured-ref";

const businessInput = businessSchema.parse({
  legalName: "Annelies Test",
  tradeName: "",
  street: "Kerkstraat 1",
  postalCode: "9000",
  city: "Gent",
  enterpriseNumber: "0403.170.701",
  vatRegistered: "on",
  iban: "BE68 5390 0754 7034",
  bic: "",
  email: "hallo@example.be",
  phone: "",
  website: "",
  paymentTermsDays: "30",
  vatRegime: "exempt_small",
  vatRegimeSince: "2026-01-01",
  accountableCopyEnabled: "",
  accountableAddress: "revenue@accountable.eu",
  invoiceFooter: "",
});

let beClientId = "";

async function draftWith(clientId: string, lines: { description: string; quantity: string; unitPrice: string }[]) {
  const id = (await db.transaction((tx) => createDraft(tx, clientId)))!;
  const input = draftSchema.parse({
    clientId,
    language: "nl",
    lines: lines.map((l) => ({ ...l, discount: "", supplyKind: "services", vatRate: "21" })),
  });
  await db.transaction((tx) => saveDraft(tx, id, input));
  return id;
}

beforeAll(async () => {
  await db.transaction((tx) => saveBusiness(tx, businessInput));
  beClientId = await db.transaction((tx) =>
    createClient(
      tx,
      clientSchema.parse({
        kind: "company",
        name: "Lumen Skincare BV",
        street: "Marktplein 3",
        postalCode: "2000",
        city: "Antwerpen",
        country: "BE",
        vatNumber: "BE 0403.170.701",
        email: "billing@lumen.example",
        language: "nl",
      }),
    ),
  );
});

afterAll(async () => {
  await getDb().sql.end();
});

describe("business profile", () => {
  it("stores the IBAN encrypted", async () => {
    const [row] = await getDb().sql`select iban_enc from business_profile`;
    expect(row!.iban_enc).not.toContain("BE68");
    expect((await getBusiness())!.iban).toBe("BE68539007547034");
  });
  it("binds encrypted values to their purpose", () => {
    const enc = encryptField("secret", "client.email");
    expect(decryptField(enc, "client.email")).toBe("secret");
    expect(() => decryptField(enc, "client.phone")).toThrow();
  });
});

describe("issuing invoices", () => {
  it("issues an exempt invoice with number, reference, PDF and UBL", async () => {
    await db.transaction((tx) => setNextNumber(tx, "invoice", 2026, 7));
    const id = await draftWith(beClientId, [{ description: "TikTok-video, 1 gesponsorde post", quantity: "1", unitPrice: "750,00" }]);
    const res = await db.transaction((tx) => issueDocument(tx, id, null, "2026-12-21"));
    expect(res).toEqual({ ok: true, number: "2026-0007" });

    const d = (await getDocument(id))!;
    expect(d.doc.status).toBe("issued");
    expect(d.doc.totalCents).toBe(75000);
    expect(d.doc.vatCents).toBe(0);
    expect(d.doc.dueDate).toBe("2027-01-20");
    expect(isValidStructuredRef(d.doc.structuredRef!)).toBe(true);
    expect(d.lines[0]!.vatCategory).toBe("E");

    const pdf = (await readFile(id, "pdf"))!;
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const ubl = (await readFile(id, "ubl"))!.toString();
    expect(ubl).toContain("<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>");
    expect(ubl).toContain("<cbc:ID>2026-0007</cbc:ID>");
    expect(ubl).toContain('<cbc:EndpointID schemeID="0208">0403170701</cbc:EndpointID>');
    expect(ubl).toContain("<cbc:ID>E</cbc:ID><cbc:Percent>0</cbc:Percent><cbc:TaxExemptionReason>Bijzondere vrijstellingsregeling kleine ondernemingen</cbc:TaxExemptionReason>");
    expect(ubl).toContain('<cbc:PayableAmount currencyID="EUR">750.00</cbc:PayableAmount>');
    expect(ubl).toContain('mimeCode="application/pdf"');
  });

  it("refuses to issue without lines and takes no number", async () => {
    const id = (await db.transaction((tx) => createDraft(tx, beClientId)))!;
    const res = await db.transaction((tx) => issueDocument(tx, id, null, "2026-12-21"));
    expect(res).toMatchObject({ ok: false, problems: ["no_lines"] });
    const next = await draftWith(beClientId, [{ description: "Story", quantity: "1", unitPrice: "100" }]);
    expect(await db.transaction((tx) => issueDocument(tx, next, null, "2026-12-21"))).toEqual({ ok: true, number: "2026-0008" });
  });

  it("never reuses a number when issuing at the same time", async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map((n) => draftWith(beClientId, [{ description: `Post ${n}`, quantity: "1", unitPrice: "10" }])));
    const results = await Promise.all(ids.map((id) => db.transaction((tx) => issueDocument(tx, id, null, "2026-12-21"))));
    const numbers = results.map((r) => ("number" in r ? r.number : "")).sort();
    expect(numbers).toEqual(["2026-0009", "2026-0010", "2026-0011", "2026-0012", "2026-0013"]);
  });

  it("does not let the numbering go backwards", async () => {
    expect(await db.transaction((tx) => setNextNumber(tx, "invoice", 2026, 3))).toBe(false);
  });
});

describe("locked documents (database level)", () => {
  it("blocks edits, deletes and line changes on issued invoices", async () => {
    const [issued] = await db.select().from(document).where(eq(document.number, "2026-0007"));
    await expect(db.update(document).set({ totalCents: 1 }).where(eq(document.id, issued!.id))).rejects.toThrow();
    await expect(db.delete(document).where(eq(document.id, issued!.id))).rejects.toThrow();
    await expect(db.update(documentLine).set({ description: "changed" }).where(eq(documentLine.documentId, issued!.id))).rejects.toThrow();
    await expect(db.update(document).set({ status: "draft" }).where(eq(document.id, issued!.id))).rejects.toThrow();
  });

  it("does not let the app role rewrite history", async () => {
    await db.transaction((tx) => audit(tx, { action: "test.event", summary: { n: 1 } }));
    await expect(db.update(auditEvent).set({ action: "x" })).rejects.toThrow();
    await expect(db.delete(auditEvent)).rejects.toThrow();
    await expect(db.delete(payment)).rejects.toThrow();
    await expect(db.execute(sql`truncate audit_event`)).rejects.toThrow();
  });

  it("keeps an intact audit chain", async () => {
    await db.transaction((tx) => audit(tx, { action: "test.event", summary: { n: 2 } }));
    expect(await verifyAuditChain()).toBeNull();
  });
});

describe("payments and credit notes", () => {
  it("marks an invoice paid once fully paid", async () => {
    const [inv] = await db.select().from(document).where(eq(document.number, "2026-0008"));
    await db.transaction((tx) => recordPayment(tx, inv!.id, { amount: 4000, paidOn: "2026-12-22", method: "transfer", note: null }, null));
    expect((await getDocument(inv!.id))!.doc.status).toBe("issued");
    await db.transaction((tx) => recordPayment(tx, inv!.id, { amount: 6000, paidOn: "2026-12-23", method: "transfer", note: null }, null));
    expect((await getDocument(inv!.id))!.doc.status).toBe("paid");
  });

  it("credits an invoice with its own number series and a reference", async () => {
    const [inv] = await db.select().from(document).where(eq(document.number, "2026-0007"));
    const cn = (await db.transaction((tx) => createCreditNote(tx, inv!.id)))!;
    const res = await db.transaction((tx) => issueDocument(tx, cn, null, "2026-12-22"));
    expect(res).toEqual({ ok: true, number: "C2026-0001" });
    const ubl = (await readFile(cn, "ubl"))!.toString();
    expect(ubl).toContain("<CreditNote ");
    expect(ubl).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    expect(ubl).toContain("<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>2026-0007</cbc:ID>");
    // A second full credit would exceed what's left.
    const again = (await db.transaction((tx) => createCreditNote(tx, inv!.id)))!;
    expect(await db.transaction((tx) => issueDocument(tx, again, null, "2026-12-22"))).toMatchObject({ ok: false, problems: ["credit_exceeds_invoice"] });
  });
});
