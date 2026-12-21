import { listDocuments, displayStatus } from "./invoices.server";
import { getBusiness } from "./business.server";
import { listClients } from "./clients.server";
import { todayInBrussels } from "~/lib/dates";
import { listStores, stockOverview } from "./stock.server";

export const EXEMPTION_LIMIT_CENTS = 25_000_00;

export async function dashboard() {
  const [docs, business, clients, stock, stores] = await Promise.all([listDocuments(), getBusiness(), listClients(), stockOverview(), listStores()]);
  const today = todayInBrussels();
  const year = today.slice(0, 4);
  let toReceive = 0;
  let overdueCount = 0;
  let overdueCents = 0;
  let invoicedThisYear = 0;
  const attention: { id: string; number: string | null; clientName: string; dueDate: string | null; outstanding: number }[] = [];
  for (const d of docs) {
    if (d.status === "draft") continue;
    const sign = d.docType === "credit_note" ? -1 : 1;
    if (d.issueDate?.startsWith(year)) invoicedThisYear += sign * d.totalCents;
    if (d.docType !== "invoice") continue;
    const st = displayStatus(d, d.paidCents, d.creditedCents, today);
    const outstanding = Math.max(0, d.totalCents - d.paidCents - d.creditedCents);
    if (st === "open" || st === "overdue" || st === "partly_paid") toReceive += outstanding;
    if (st === "overdue") {
      overdueCount++;
      overdueCents += outstanding;
      attention.push({ id: d.id, number: d.number, clientName: d.clientName, dueDate: d.dueDate, outstanding });
    }
  }
  return {
    setup: {
      business: !!business,
      client: clients.length > 0,
      invoice: docs.some((d) => d.status !== "draft"),
      book: stock.titles.length > 0,
    },
    lowStock: stock.titles.filter((t) => t.low).map((t) => ({ id: t.id, name: t.name, atHome: t.atHome })),
    toInvoice: stores.filter((s) => s.toInvoice > 0).map((s) => ({ id: s.id, name: s.name, copies: s.toInvoice })),
    copiesInStores: stores.reduce((a, s) => a + s.held, 0),
    hasStores: stores.length > 0,
    exempt: business?.vatRegime !== "standard",
    toReceive,
    overdueCount,
    overdueCents,
    invoicedThisYear,
    exemptionUsed: Math.max(0, invoicedThisYear) / EXEMPTION_LIMIT_CENTS,
    attention,
    drafts: docs.filter((d) => d.status === "draft").length,
  };
}
