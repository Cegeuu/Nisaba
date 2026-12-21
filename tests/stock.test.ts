// Stock and consignment, against a real PostgreSQL as the app's own role.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, getDb } from "~/server/db.server";
import { document, saleInvoice, stockMovement } from "~/server/schema";
import { businessSchema, getBusiness, saveBusiness } from "~/server/business.server";
import { clientSchema, createClient } from "~/server/clients.server";
import { deleteDraft, getDocument, issueDocument } from "~/server/invoices.server";
import {
  balances,
  createLocation,
  createTitle,
  getStore,
  homeLocation,
  invoiceSales,
  parsePercentToBp,
  recordCount,
  recordMovements,
  sellOutright,
  setLocationArchived,
  getLocation,
  stockOverview,
  storeUnitPrice,
  titleSchema,
} from "~/server/stock.server";
import { normaliseIsbn13 } from "~/lib/identifiers";

let home = "";
let mechelen = "";
let hasselt = "";
let dichter = "";
let echt = "";
let valentina = "";

const qty = async (titleId: string, locationId: string) =>
  (await balances(db, { titleIds: [titleId], locationId })).find((b) => b.titleId === titleId)?.quantity ?? 0;

const move = (input: Parameters<typeof recordMovements>[1]) => db.transaction((tx) => recordMovements(tx, input, null));

beforeAll(async () => {
  if (!(await getBusiness())) {
    await db.transaction((tx) =>
      saveBusiness(
        tx,
        businessSchema.parse({
          legalName: "Annelies Test",
          tradeName: "",
          bic: "",
          phone: "",
          website: "",
          accountableCopyEnabled: "",
          invoiceFooter: "",
          street: "Kerkstraat 1",
          postalCode: "9000",
          city: "Gent",
          enterpriseNumber: "0403.170.701",
          vatRegistered: "on",
          iban: "BE68 5390 0754 7034",
          email: "hallo@example.be",
          paymentTermsDays: "30",
          vatRegime: "exempt_small",
          vatRegimeSince: "2026-01-01",
          accountableAddress: "revenue@accountable.eu",
        }),
      ),
    );
  }
  const chain = await db.transaction((tx) =>
    createClient(
      tx,
      clientSchema.parse({ kind: "company", name: "Standaard Boekhandel NV", street: "Industriepark 1", postalCode: "2220", city: "Heist-op-den-Berg", country: "BE", vatNumber: "BE 0403.170.701", language: "nl" }),
    ),
  );
  home = (await homeLocation()).id;
  mechelen = (await db.transaction((tx) => createLocation(tx, { kind: "store", name: "Standaard Boekhandel Mechelen", clientId: chain, commissionBp: 3000 })))!;
  hasselt = (await db.transaction((tx) => createLocation(tx, { kind: "store", name: "Standaard Boekhandel Hasselt", clientId: chain, commissionBp: 3500 })))!;
  const add = (name: string, price: string, isbn: string) => db.transaction((tx) => createTitle(tx, titleSchema.parse({ name, retailPrice: price, isbn })));
  dichter = await add("Dicht(er) bij mij", "19,99", "9798287959159");
  echt = await add("Dit is niet echt", "23,99", "978-94-654-4922-7");
  valentina = await add("Valentina", "21,50", "9789464313956");
});

afterAll(async () => {
  await getDb().sql.end();
});

describe("helpers", () => {
  it("parses percentages and computes the shop price", () => {
    expect(parsePercentToBp("30")).toBe(3000);
    expect(parsePercentToBp("27,5")).toBe(2750);
    expect(parsePercentToBp("101")).toBeNull();
    expect(storeUnitPrice(2399, 3000)).toBe(1679); // 16.793 → 16.79
    expect(storeUnitPrice(1999, 3500)).toBe(1299); // 12.9935 → 12.99
  });
  it("checks ISBN-13", () => {
    expect(normaliseIsbn13("978-94-643-1395-6")).toBe("9789464313956");
    expect(normaliseIsbn13("9789464313957")).toBeNull();
  });
});

describe("movements", () => {
  it("counts stock from movements", async () => {
    const r = await move({ reason: "opening", date: "2026-12-01", fromId: null, toId: home, note: null, items: [{ titleId: dichter, quantity: 40 }, { titleId: echt, quantity: 150 }, { titleId: valentina, quantity: 12 }] });
    expect(r.ok).toBe(true);
    await move({ reason: "moved", date: "2026-12-02", fromId: home, toId: mechelen, note: null, items: [{ titleId: dichter, quantity: 5 }, { titleId: echt, quantity: 10 }] });
    await move({ reason: "moved", date: "2026-12-02", fromId: home, toId: hasselt, note: null, items: [{ titleId: echt, quantity: 20 }] });
    expect(await qty(echt, home)).toBe(120);
    expect(await qty(echt, mechelen)).toBe(10);
    expect(await qty(dichter, mechelen)).toBe(5);
  });

  it("refuses to move more than there is, and records nothing", async () => {
    const before = (await db.select().from(stockMovement)).length;
    const r = await move({ reason: "moved", date: "2026-12-03", fromId: home, toId: mechelen, note: null, items: [{ titleId: valentina, quantity: 13 }] });
    expect(r).toEqual({ ok: false, problem: { code: "not_enough", titleId: valentina, available: 12 } });
    expect((await db.select().from(stockMovement)).length).toBe(before);
  });

  it("refuses shapes that don't fit the reason", async () => {
    const r = await move({ reason: "sold", date: "2026-12-03", fromId: null, toId: home, note: null, items: [{ titleId: echt, quantity: 1 }] });
    expect(r.ok).toBe(false);
  });

  it("never oversells under concurrent requests", async () => {
    // 12 Valentina copies at home; 5 requests of 3 each: only 4 can succeed.
    const results = await Promise.all(
      Array.from({ length: 5 }, () => move({ reason: "sold", date: "2026-12-04", fromId: home, toId: null, note: "beurs", items: [{ titleId: valentina, quantity: 3 }] })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(4);
    expect(await qty(valentina, home)).toBe(0);
  });

  it("is append-only", async () => {
    await expect(db.execute(sql`update stock_movement set quantity = 1`)).rejects.toThrow();
    await expect(db.execute(sql`delete from stock_movement`)).rejects.toThrow();
  });

  it("records count corrections for differences only", async () => {
    const r = await db.transaction((tx) => recordCount(tx, { locationId: home, date: "2026-12-05", note: "telling", counts: new Map([[echt, 118], [dichter, 35]]) }, null));
    expect(r).toEqual({ ok: true, corrections: 1 });
    expect(await qty(echt, home)).toBe(118);
  });
});

describe("consignment", () => {
  it("turns reported sales into a draft invoice with the shop's commission", async () => {
    await move({ reason: "sold", date: "2026-12-10", fromId: mechelen, toId: null, note: null, items: [{ titleId: echt, quantity: 6 }, { titleId: dichter, quantity: 2 }] });
    let store = (await getStore(mechelen))!;
    expect(store.toInvoiceCopies).toBe(8);
    expect(store.held.find((h) => h.titleId === echt)?.quantity).toBe(4);

    const r = await db.transaction((tx) => invoiceSales(tx, mechelen, null));
    expect(r.ok).toBe(true);
    const id = (r as { documentId: string }).documentId;
    const detail = (await getDocument(id))!;
    expect(detail.lines.map((l) => [l.description.replace(/\u00a0/g, " "), l.quantityMilli, l.unitPriceCents])).toEqual([
      ["Dicht(er) bij mij – verkoopprijs € 19,99 min 30% commissie", 2000, 1399],
      ["Dit is niet echt – verkoopprijs € 23,99 min 30% commissie", 6000, 1679],
    ]);
    expect(detail.doc.totalCents).toBe(2 * 1399 + 6 * 1679);
    expect(detail.doc.supplyDate).toBe("2026-12-10");

    store = (await getStore(mechelen))!;
    expect(store.toInvoiceCopies).toBe(0);
    // Nothing left: a second invoice isn't made.
    expect(await db.transaction((tx) => invoiceSales(tx, mechelen, null))).toEqual({ ok: false, problem: "nothing_to_invoice" });

    // Deleting the draft frees the sales again.
    await db.transaction((tx) => deleteDraft(tx, id));
    expect((await getStore(mechelen))!.toInvoiceCopies).toBe(8);
  });

  it("locks the link once the invoice is issued", async () => {
    const r = await db.transaction((tx) => invoiceSales(tx, mechelen, null));
    const id = (r as { documentId: string }).documentId;
    const issued = await db.transaction((tx) => issueDocument(tx, id, null, "2026-12-11"));
    expect(issued.ok).toBe(true);
    await expect(db.delete(saleInvoice).where(eq(saleInvoice.documentId, id))).rejects.toThrow();
    const [doc] = await db.select().from(document).where(eq(document.id, id));
    expect(doc!.status).toBe("issued");
  });

  it("sells outright from home with the invoice in one step", async () => {
    const before = await qty(echt, home);
    const r = await db.transaction((tx) => sellOutright(tx, hasselt, "2026-12-12", [{ titleId: echt, quantity: 10 }], null));
    expect(r.ok).toBe(true);
    expect(await qty(echt, home)).toBe(before - 10);
    const detail = (await getDocument((r as { documentId: string }).documentId))!;
    expect(detail.lines[0]!.unitPriceCents).toBe(storeUnitPrice(2399, 3500));
    expect(detail.lines[0]!.description).toContain("korting");
    expect(detail.doc.publicNote).toBe("Levering aan Standaard Boekhandel Hasselt.");
  });

  it("only archives a place once it's empty", async () => {
    const loc = (await getLocation(hasselt))!;
    expect(await db.transaction((tx) => setLocationArchived(tx, loc, true))).toBe(false);
    await move({ reason: "returned", date: "2026-12-13", fromId: hasselt, toId: home, note: null, items: [{ titleId: echt, quantity: 20 }] });
    expect(await db.transaction((tx) => setLocationArchived(tx, loc, true))).toBe(true);
  });

  it("shows totals per title on the overview", async () => {
    const { titles } = await stockOverview();
    const e = titles.find((x) => x.id === echt)!;
    expect(e.sold).toBe(6 + 10);
    expect(e.total).toBe(await qty(echt, home) + await qty(echt, mechelen));
  });
});
