// UBL 2.1 invoice and credit note following Peppol BIS Billing 3.0 (EN 16931).
// Element order follows the UBL schema, which validators enforce.
import type { DocumentRow, LineRow } from "./invoices.server";
import type { PartySnapshot } from "./schema";
import type { VatGroup } from "~/lib/totals";
import { centsToDecimalString, milliToDecimalString } from "~/lib/money";
import { formatStructuredRef } from "~/lib/structured-ref";
import { docText } from "~/i18n/doc-text";

const CUSTOMIZATION = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
const PROFILE = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

const EXEMPTION_CODE: Record<string, string | undefined> = {
  AE: "VATEX-EU-AE",
  O: "VATEX-EU-O",
};

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Strip characters that are not allowed in XML 1.0.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

const el = (name: string, value: string | number | null | undefined, attrs: Record<string, string> = {}) => {
  if (value === null || value === undefined || value === "") return "";
  const a = Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");
  return `<${name}${a}>${escapeXml(String(value))}</${name}>`;
};
const amount = (name: string, cents: number) => el(name, centsToDecimalString(cents), { currencyID: "EUR" });

function endpoint(p: PartySnapshot): string {
  const id = p.peppolId;
  if (id) {
    const [scheme, value] = id.split(":");
    return el("cbc:EndpointID", value!, { schemeID: scheme! });
  }
  // No Peppol id (e-mail clients): EAS code "EM" is the electronic address scheme for e-mail.
  if (p.email) return el("cbc:EndpointID", p.email, { schemeID: "EM" });
  return "";
}

function address(p: PartySnapshot): string {
  return (
    "<cac:PostalAddress>" +
    el("cbc:StreetName", p.street) +
    el("cbc:CityName", p.city) +
    el("cbc:PostalZone", p.postalCode) +
    `<cac:Country>${el("cbc:IdentificationCode", p.country)}</cac:Country>` +
    "</cac:PostalAddress>"
  );
}

function party(p: PartySnapshot, opts: { withVat: boolean; isSeller: boolean }): string {
  const legalId =
    p.enterpriseNumber ? el("cbc:CompanyID", p.enterpriseNumber, { schemeID: "0208" })
    : p.vatNumber?.startsWith("BE") ? el("cbc:CompanyID", p.vatNumber.slice(2), { schemeID: "0208" })
    : "";
  return (
    "<cac:Party>" +
    endpoint(p) +
    `<cac:PartyName>${el("cbc:Name", p.tradeName || p.name)}</cac:PartyName>` +
    address(p) +
    (opts.withVat && p.vatNumber
      ? `<cac:PartyTaxScheme>${el("cbc:CompanyID", p.vatNumber)}<cac:TaxScheme>${el("cbc:ID", "VAT")}</cac:TaxScheme></cac:PartyTaxScheme>`
      : "") +
    `<cac:PartyLegalEntity>${el("cbc:RegistrationName", p.name)}${legalId}</cac:PartyLegalEntity>` +
    (opts.isSeller && (p.email || p.phone)
      ? `<cac:Contact>${el("cbc:Telephone", p.phone)}${el("cbc:ElectronicMail", p.email)}</cac:Contact>`
      : "") +
    "</cac:Party>"
  );
}

function taxCategory(tag: string, category: string, rate: number, lang: "nl" | "en"): string {
  const reason = category === "E" || category === "AE" || category === "O" ? docText(lang).mentions[category] : null;
  const code = EXEMPTION_CODE[category];
  return (
    `<${tag}>` +
    el("cbc:ID", category) +
    el("cbc:Percent", String(rate)) +
    (tag === "cac:TaxCategory" && code ? el("cbc:TaxExemptionReasonCode", code) : "") +
    (tag === "cac:TaxCategory" && reason ? el("cbc:TaxExemptionReason", reason) : "") +
    `<cac:TaxScheme>${el("cbc:ID", "VAT")}</cac:TaxScheme>` +
    `</${tag}>`
  );
}

export function buildUbl(
  doc: DocumentRow,
  lines: LineRow[],
  groups: VatGroup[],
  pdf: Buffer | null,
  original: { number: string | null; issueDate: string | null } | null,
): string {
  if (!doc.number || !doc.issueDate || !doc.sellerSnapshot || !doc.clientSnapshot) {
    throw new Error("only issued documents can be exported to UBL");
  }
  const isCredit = doc.docType === "credit_note";
  const root = isCredit ? "CreditNote" : "Invoice";
  const lineTag = isCredit ? "cac:CreditNoteLine" : "cac:InvoiceLine";
  const qtyTag = isCredit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity";
  const lang = doc.language;
  const t = docText(lang);
  // Outside-scope supplies (category O) must not carry VAT numbers (rule BR-O-02/03).
  const anyOutsideScope = lines.some((l) => l.vatCategory === "O");
  const seller = doc.sellerSnapshot;
  const buyer = doc.clientSnapshot;

  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" ` +
      `xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" ` +
      `xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
  );
  parts.push(el("cbc:CustomizationID", CUSTOMIZATION));
  parts.push(el("cbc:ProfileID", PROFILE));
  parts.push(el("cbc:ID", doc.number));
  parts.push(el("cbc:IssueDate", doc.issueDate));
  if (!isCredit) parts.push(el("cbc:DueDate", doc.dueDate));
  parts.push(el(isCredit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode", isCredit ? "381" : "380"));
  if (doc.publicNote) parts.push(el("cbc:Note", doc.publicNote));
  parts.push(el("cbc:DocumentCurrencyCode", "EUR"));
  // Peppol requires a buyer reference or an order reference (PEPPOL-EN16931-R003).
  parts.push(el("cbc:BuyerReference", doc.buyerReference || doc.number));
  if (isCredit && original?.number) {
    parts.push(
      `<cac:BillingReference><cac:InvoiceDocumentReference>${el("cbc:ID", original.number)}${el("cbc:IssueDate", original.issueDate)}</cac:InvoiceDocumentReference></cac:BillingReference>`,
    );
  }
  if (pdf) {
    const filename = `${doc.number}.pdf`;
    parts.push(
      `<cac:AdditionalDocumentReference>${el("cbc:ID", doc.number)}<cac:Attachment>` +
        el("cbc:EmbeddedDocumentBinaryObject", pdf.toString("base64"), { mimeCode: "application/pdf", filename }) +
        `</cac:Attachment></cac:AdditionalDocumentReference>`,
    );
  }
  parts.push(`<cac:AccountingSupplierParty>${party(seller, { withVat: !anyOutsideScope, isSeller: true })}</cac:AccountingSupplierParty>`);
  parts.push(`<cac:AccountingCustomerParty>${party(buyer, { withVat: !anyOutsideScope, isSeller: false })}</cac:AccountingCustomerParty>`);
  if (doc.supplyDate) parts.push(`<cac:Delivery>${el("cbc:ActualDeliveryDate", doc.supplyDate)}</cac:Delivery>`);
  if (seller.iban) {
    parts.push(
      `<cac:PaymentMeans>` +
        el("cbc:PaymentMeansCode", "30", { name: "Credit transfer" }) +
        (doc.structuredRef ? el("cbc:PaymentID", formatStructuredRef(doc.structuredRef)) : "") +
        `<cac:PayeeFinancialAccount>${el("cbc:ID", seller.iban)}${el("cbc:Name", seller.name)}` +
        (seller.bic ? `<cac:FinancialInstitutionBranch>${el("cbc:ID", seller.bic)}</cac:FinancialInstitutionBranch>` : "") +
        `</cac:PayeeFinancialAccount></cac:PaymentMeans>`,
    );
  }
  if (!isCredit && doc.dueDate) parts.push(`<cac:PaymentTerms>${el("cbc:Note", t.paymentTermsNote(doc.dueDate))}</cac:PaymentTerms>`);

  parts.push(`<cac:TaxTotal>${amount("cbc:TaxAmount", doc.vatCents)}`);
  for (const g of groups) {
    parts.push(
      `<cac:TaxSubtotal>${amount("cbc:TaxableAmount", g.taxableCents)}${amount("cbc:TaxAmount", g.vatCents)}` +
        taxCategory("cac:TaxCategory", g.category, g.rate, lang) +
        `</cac:TaxSubtotal>`,
    );
  }
  parts.push(`</cac:TaxTotal>`);

  parts.push(
    `<cac:LegalMonetaryTotal>` +
      amount("cbc:LineExtensionAmount", doc.subtotalCents) +
      amount("cbc:TaxExclusiveAmount", doc.subtotalCents) +
      amount("cbc:TaxInclusiveAmount", doc.totalCents) +
      amount("cbc:PayableAmount", doc.totalCents) +
      `</cac:LegalMonetaryTotal>`,
  );

  for (const l of lines) {
    parts.push(
      `<${lineTag}>` +
        el("cbc:ID", String(l.position)) +
        el(qtyTag, milliToDecimalString(l.quantityMilli), { unitCode: "C62" }) +
        amount("cbc:LineExtensionAmount", l.netCents) +
        (l.discountCents > 0
          ? `<cac:AllowanceCharge>${el("cbc:ChargeIndicator", "false")}${el("cbc:AllowanceChargeReason", t.discount)}${amount("cbc:Amount", l.discountCents)}</cac:AllowanceCharge>`
          : "") +
        `<cac:Item>` +
        (l.description.length > 200 ? el("cbc:Description", l.description) : "") +
        el("cbc:Name", l.description.slice(0, 200)) +
        taxCategory("cac:ClassifiedTaxCategory", l.vatCategory ?? "E", l.appliedVatRate ?? 0, lang) +
        `</cac:Item>` +
        `<cac:Price>${amount("cbc:PriceAmount", l.unitPriceCents)}</cac:Price>` +
        `</${lineTag}>`,
    );
  }
  parts.push(`</${root}>`);
  return parts.join("");
}
