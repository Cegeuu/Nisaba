// Text printed on invoices, credit notes and their e-mails, per invoice language.
// Kept apart from the UI strings because these are legal documents: change the
// wording only after checking it with Accountable's tax help or an accountant.
import { formatDate, formatMoney } from "~/lib/format";
import type { VatCategory } from "~/lib/vat-rules";

export interface DocText {
  invoice: string;
  creditNote: string;
  number: string;
  issueDate: string;
  supplyDate: string;
  dueDate: string;
  creditsInvoice: (number: string, date: string) => string;
  billedTo: string;
  from: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  amount: string;
  vat: string;
  subtotal: string;
  vatAt: (rate: number) => string;
  total: string;
  totalCredit: string;
  payTo: string;
  payBy: (date: string) => string;
  reference: string;
  enterpriseNumber: string;
  vatNumber: string;
  paymentTermsNote: (dueDate: string) => string;
  mentions: Record<Extract<VatCategory, "E" | "AE" | "O">, string>;
  emailSubject: (kind: "invoice" | "credit_note", number: string, seller: string) => string;
  emailBody: (kind: "invoice" | "credit_note", opts: { number: string; total: number; dueDate: string | null; ref: string | null; seller: string }) => string;
}

const nl: DocText = {
  invoice: "Factuur",
  creditNote: "Creditnota",
  number: "Nummer",
  issueDate: "Factuurdatum",
  supplyDate: "Leverdatum",
  dueDate: "Vervaldatum",
  creditsInvoice: (n, d) => `Crediteert factuur ${n} van ${formatDate(d, "nl")}`,
  billedTo: "Aan",
  from: "Van",
  description: "Omschrijving",
  quantity: "Aantal",
  unitPrice: "Eenheidsprijs",
  discount: "Korting",
  amount: "Bedrag",
  vat: "Btw",
  subtotal: "Subtotaal",
  vatAt: (r) => `Btw ${r}%`,
  total: "Totaal te betalen",
  totalCredit: "Totaal gecrediteerd",
  payTo: "Betalen op rekening",
  payBy: (d) => `Graag te betalen vóór ${formatDate(d, "nl")}`,
  reference: "Mededeling",
  enterpriseNumber: "Ondernemingsnummer",
  vatNumber: "Btw-nummer",
  paymentTermsNote: (d) => `Te betalen vóór ${formatDate(d, "nl")}`,
  mentions: {
    E: "Bijzondere vrijstellingsregeling kleine ondernemingen",
    AE: "Btw verlegd – art. 196 Richtlijn 2006/112/EG",
    O: "Niet onderworpen aan Belgische btw – art. 21, § 2 W.Btw",
  },
  emailSubject: (k, n, s) => `${k === "invoice" ? "Factuur" : "Creditnota"} ${n} van ${s}`,
  emailBody: (k, o) =>
    k === "invoice"
      ? `Beste,\n\nIn bijlage vind je factuur ${o.number} voor een bedrag van ${formatMoney(o.total, "nl")}.` +
        (o.dueDate ? ` Graag te betalen vóór ${formatDate(o.dueDate, "nl")}` : "") +
        (o.ref ? ` met mededeling ${o.ref}.` : ".") +
        `\n\nAlvast bedankt!\n\n${o.seller}`
      : `Beste,\n\nIn bijlage vind je creditnota ${o.number} voor een bedrag van ${formatMoney(o.total, "nl")}.\n\nMet vriendelijke groeten,\n\n${o.seller}`,
};

const en: DocText = {
  invoice: "Invoice",
  creditNote: "Credit note",
  number: "Number",
  issueDate: "Invoice date",
  supplyDate: "Supply date",
  dueDate: "Due date",
  creditsInvoice: (n, d) => `Credits invoice ${n} of ${formatDate(d, "en")}`,
  billedTo: "Billed to",
  from: "From",
  description: "Description",
  quantity: "Qty",
  unitPrice: "Unit price",
  discount: "Discount",
  amount: "Amount",
  vat: "VAT",
  subtotal: "Subtotal",
  vatAt: (r) => `VAT ${r}%`,
  total: "Total due",
  totalCredit: "Total credited",
  payTo: "Pay to account",
  payBy: (d) => `Please pay by ${formatDate(d, "en")}`,
  reference: "Reference",
  enterpriseNumber: "Enterprise number",
  vatNumber: "VAT number",
  paymentTermsNote: (d) => `Payable by ${formatDate(d, "en")}`,
  mentions: {
    E: "Special VAT exemption scheme for small enterprises (Bijzondere vrijstellingsregeling kleine ondernemingen)",
    AE: "Reverse charge – art. 196 VAT Directive 2006/112/EC",
    O: "Not subject to Belgian VAT – art. 21 § 2 Belgian VAT Code",
  },
  emailSubject: (k, n, s) => `${k === "invoice" ? "Invoice" : "Credit note"} ${n} from ${s}`,
  emailBody: (k, o) =>
    k === "invoice"
      ? `Hello,\n\nPlease find attached invoice ${o.number} for ${formatMoney(o.total, "en")}.` +
        (o.dueDate ? ` Please pay by ${formatDate(o.dueDate, "en")}` : "") +
        (o.ref ? ` using the reference ${o.ref}.` : ".") +
        `\n\nThank you!\n\n${o.seller}`
      : `Hello,\n\nPlease find attached credit note ${o.number} for ${formatMoney(o.total, "en")}.\n\nKind regards,\n\n${o.seller}`,
};

export function docText(lang: "nl" | "en"): DocText {
  return lang === "en" ? en : nl;
}

/** Wording for invoice lines and notes made from stock sales. */
export function stockDocText(lang: "nl" | "en") {
  return lang === "en"
    ? {
        consignmentLine: (title: string, retail: number, pct: string) =>
          `${title} – retail price ${formatMoney(retail, "en")} less ${pct}% commission`,
        outrightLine: (title: string, retail: number, pct: string) =>
          `${title} – retail price ${formatMoney(retail, "en")} less ${pct}% discount`,
        consignmentNote: (store: string, upTo: string) => `Consignment ${store}: copies reported sold up to ${formatDate(upTo, "en")}.`,
        outrightNote: (store: string) => `Delivery to ${store}.`,
      }
    : {
        consignmentLine: (title: string, retail: number, pct: string) =>
          `${title} – verkoopprijs ${formatMoney(retail, "nl")} min ${pct}% commissie`,
        outrightLine: (title: string, retail: number, pct: string) =>
          `${title} – verkoopprijs ${formatMoney(retail, "nl")} min ${pct}% korting`,
        consignmentNote: (store: string, upTo: string) => `Consignatie ${store}: verkochte exemplaren gemeld tot ${formatDate(upTo, "nl")}.`,
        outrightNote: (store: string) => `Levering aan ${store}.`,
      };
}
