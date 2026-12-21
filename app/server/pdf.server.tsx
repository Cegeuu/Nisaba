// Invoice and credit note PDF in her house style: parchment-free white paper for
// printing, Marcellus for headings, Instrument Sans for everything else, lapis
// for the accents. Rendered in-process with @react-pdf (no browser needed).
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { existsSync } from "node:fs";
import path from "node:path";
import type { DocumentRow, LineRow } from "./invoices.server";
import type { VatGroup } from "~/lib/totals";
import { formatDate, formatMoney, formatQuantity } from "~/lib/format";
import { formatEnterpriseNumber, formatIban, formatVatNumber } from "~/lib/identifiers";
import { formatStructuredRef } from "~/lib/structured-ref";
import { docText } from "~/i18n/doc-text";

function fontsDir(): string {
  // Works from the repository (dev, tests) and from the production image.
  const candidates = [path.resolve(process.cwd(), "assets/fonts"), path.resolve("/app/assets/fonts")];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}

let fontsRegistered = false;
function registerFonts() {
  if (fontsRegistered) return;
  const dir = fontsDir();
  Font.register({ family: "Marcellus", src: path.join(dir, "marcellus-latin-400-normal.woff") });
  Font.register({
    family: "Instrument Sans",
    fonts: [
      { src: path.join(dir, "instrument-sans-latin-400-normal.woff"), fontWeight: 400 },
      { src: path.join(dir, "instrument-sans-latin-600-normal.woff"), fontWeight: 600 },
    ],
  });
  // Never split words; invoices read better unhyphenated.
  Font.registerHyphenationCallback((word) => [word]);
  fontsRegistered = true;
}

const C = {
  ink: "#231c16",
  muted: "#6a5d50",
  line: "#d9cebd",
  lapis: "#21407e",
  lapisSoft: "#dfe5f1",
  sunken: "#f6f1e7",
};

const s = StyleSheet.create({
  page: { fontFamily: "Instrument Sans", fontSize: 9.5, color: C.ink, paddingTop: 44, paddingBottom: 56, paddingHorizontal: 48, lineHeight: 1.4 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 28 },
  sellerName: { fontFamily: "Marcellus", fontSize: 20, lineHeight: 1.25, color: C.lapis, marginBottom: 6 },
  title: { fontFamily: "Marcellus", fontSize: 26, lineHeight: 1.25, color: C.ink, textAlign: "right", marginBottom: 6 },
  muted: { color: C.muted },
  small: { fontSize: 8.5 },
  metaRow: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  metaLabel: { color: C.muted, width: 90, textAlign: "right" },
  metaValue: { width: 90, textAlign: "right" },
  parties: { flexDirection: "row", gap: 24, marginBottom: 24 },
  partyBox: { flex: 1, padding: 12, borderRadius: 6, backgroundColor: C.sunken },
  label: { fontSize: 8, color: C.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4 },
  bold: { fontWeight: 600 },
  table: { marginTop: 4 },
  th: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: C.ink, paddingBottom: 4, marginBottom: 2 },
  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.line, paddingVertical: 5 },
  cDesc: { flex: 1, paddingRight: 8 },
  cQty: { width: 44, textAlign: "right" },
  cPrice: { width: 72, textAlign: "right" },
  cDisc: { width: 60, textAlign: "right" },
  cVat: { width: 40, textAlign: "right" },
  cAmt: { width: 76, textAlign: "right" },
  totals: { marginTop: 12, marginLeft: "auto", width: 230 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grandTotal: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: C.ink, marginTop: 4, paddingTop: 6, fontSize: 12, fontWeight: 600 },
  mention: { marginTop: 18, padding: 8, borderLeftWidth: 0, backgroundColor: C.lapisSoft, borderRadius: 4, fontSize: 9 },
  payBox: { marginTop: 18, padding: 12, borderWidth: 1, borderColor: C.line, borderRadius: 6 },
  payRow: { flexDirection: "row", marginBottom: 2 },
  payLabel: { width: 110, color: C.muted },
  footer: { position: "absolute", bottom: 24, left: 48, right: 48, fontSize: 7.5, color: C.muted, textAlign: "center" },
});

export async function renderDocumentPdf(
  doc: DocumentRow,
  lines: LineRow[],
  groups: VatGroup[],
  original: { number: string | null; issueDate: string | null } | null,
): Promise<Buffer> {
  registerFonts();
  const lang = doc.language;
  const t = docText(lang);
  const seller = doc.sellerSnapshot!;
  const buyer = doc.clientSnapshot!;
  const isCredit = doc.docType === "credit_note";
  const showVat = groups.some((g) => g.rate > 0);
  const showDiscount = lines.some((l) => l.discountCents > 0);
  const mentions = [...new Set(groups.map((g) => g.category))]
    .filter((c): c is "E" | "AE" | "O" => c === "E" || c === "AE" || c === "O")
    .map((c) => t.mentions[c]);
  const money = (c: number) => formatMoney(c, lang);

  const pdf = (
    <Document title={`${isCredit ? t.creditNote : t.invoice} ${doc.number}`} author={seller.name} creator="Nisaba" producer="Nisaba">
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View>
            <Text style={s.sellerName}>{seller.tradeName || seller.name}</Text>
            {seller.tradeName ? <Text style={s.muted}>{seller.name}</Text> : null}
            <Text style={s.muted}>{seller.street}</Text>
            <Text style={s.muted}>{`${seller.postalCode} ${seller.city}`}</Text>
            {seller.email ? <Text style={s.muted}>{seller.email}</Text> : null}
            {seller.website ? <Text style={s.muted}>{seller.website}</Text> : null}
          </View>
          <View>
            <Text style={s.title}>{isCredit ? t.creditNote : t.invoice}</Text>
            <View style={s.metaRow}>
              <Text style={s.metaLabel}>{t.number}</Text>
              <Text style={[s.metaValue, s.bold]}>{doc.number}</Text>
            </View>
            <View style={s.metaRow}>
              <Text style={s.metaLabel}>{t.issueDate}</Text>
              <Text style={s.metaValue}>{formatDate(doc.issueDate, lang)}</Text>
            </View>
            {doc.supplyDate && doc.supplyDate !== doc.issueDate ? (
              <View style={s.metaRow}>
                <Text style={s.metaLabel}>{t.supplyDate}</Text>
                <Text style={s.metaValue}>{formatDate(doc.supplyDate, lang)}</Text>
              </View>
            ) : null}
            {!isCredit ? (
              <View style={s.metaRow}>
                <Text style={s.metaLabel}>{t.dueDate}</Text>
                <Text style={s.metaValue}>{formatDate(doc.dueDate, lang)}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={s.parties}>
          <View style={s.partyBox}>
            <Text style={s.label}>{t.from}</Text>
            <Text style={s.bold}>{seller.name}</Text>
            <Text>{seller.street}</Text>
            <Text>{`${seller.postalCode} ${seller.city}`}</Text>
            {seller.vatNumber ? (
              <Text>{`${t.vatNumber}: BE ${formatEnterpriseNumber(seller.vatNumber.slice(2))}`}</Text>
            ) : seller.enterpriseNumber ? (
              <Text>{`${t.enterpriseNumber}: ${formatEnterpriseNumber(seller.enterpriseNumber)}`}</Text>
            ) : null}
          </View>
          <View style={s.partyBox}>
            <Text style={s.label}>{t.billedTo}</Text>
            <Text style={s.bold}>{buyer.name}</Text>
            {buyer.contactName ? <Text>{buyer.contactName}</Text> : null}
            <Text>{buyer.street}</Text>
            <Text>{`${buyer.postalCode} ${buyer.city}${buyer.country !== "BE" ? `, ${buyer.country}` : ""}`}</Text>
            {buyer.vatNumber ? <Text>{`${t.vatNumber}: ${formatVatNumber(buyer.vatNumber)}`}</Text> : null}
          </View>
        </View>

        {isCredit && original?.number && original.issueDate ? (
          <Text style={{ marginBottom: 12 }}>{t.creditsInvoice(original.number, original.issueDate)}</Text>
        ) : null}

        <View style={s.table}>
          <View style={s.th}>
            <Text style={[s.cDesc, s.label]}>{t.description}</Text>
            <Text style={[s.cQty, s.label]}>{t.quantity}</Text>
            <Text style={[s.cPrice, s.label]}>{t.unitPrice}</Text>
            {showDiscount ? <Text style={[s.cDisc, s.label]}>{t.discount}</Text> : null}
            {showVat ? <Text style={[s.cVat, s.label]}>{t.vat}</Text> : null}
            <Text style={[s.cAmt, s.label]}>{t.amount}</Text>
          </View>
          {lines.map((l) => (
            <View key={l.id} style={s.tr} wrap={false}>
              <Text style={s.cDesc}>{l.description}</Text>
              <Text style={s.cQty}>{formatQuantity(l.quantityMilli, lang)}</Text>
              <Text style={s.cPrice}>{money(l.unitPriceCents)}</Text>
              {showDiscount ? <Text style={s.cDisc}>{l.discountCents ? `− ${money(l.discountCents)}` : ""}</Text> : null}
              {showVat ? <Text style={s.cVat}>{`${l.appliedVatRate ?? 0}%`}</Text> : null}
              <Text style={s.cAmt}>{money(l.netCents)}</Text>
            </View>
          ))}
        </View>

        <View style={s.totals} wrap={false}>
          <View style={s.totalRow}>
            <Text style={s.muted}>{t.subtotal}</Text>
            <Text>{money(doc.subtotalCents)}</Text>
          </View>
          {groups.map((g) => (
            <View key={`${g.category}${g.rate}`} style={s.totalRow}>
              <Text style={s.muted}>{t.vatAt(g.rate)}</Text>
              <Text>{money(g.vatCents)}</Text>
            </View>
          ))}
          <View style={s.grandTotal}>
            <Text>{isCredit ? t.totalCredit : t.total}</Text>
            <Text>{money(doc.totalCents)}</Text>
          </View>
        </View>

        {mentions.map((m) => (
          <Text key={m} style={s.mention}>
            {m}
          </Text>
        ))}

        {doc.publicNote ? <Text style={{ marginTop: 14 }}>{doc.publicNote}</Text> : null}

        {!isCredit && seller.iban ? (
          <View style={s.payBox} wrap={false}>
            <Text style={[s.bold, { marginBottom: 6 }]}>{doc.dueDate ? t.payBy(doc.dueDate) : t.payTo}</Text>
            <View style={s.payRow}>
              <Text style={s.payLabel}>{t.payTo}</Text>
              <Text style={s.bold}>{formatIban(seller.iban)}</Text>
            </View>
            {seller.bic ? (
              <View style={s.payRow}>
                <Text style={s.payLabel}>BIC</Text>
                <Text>{seller.bic}</Text>
              </View>
            ) : null}
            {doc.structuredRef ? (
              <View style={s.payRow}>
                <Text style={s.payLabel}>{t.reference}</Text>
                <Text style={s.bold}>{formatStructuredRef(doc.structuredRef)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <Text style={s.footer} fixed>
          {[
            seller.name,
            seller.enterpriseNumber ? `${t.enterpriseNumber} ${formatEnterpriseNumber(seller.enterpriseNumber)}` : null,
            seller.iban ? formatIban(seller.iban) : null,
            seller.footer,
          ]
            .filter(Boolean)
            .join("  ·  ")}
        </Text>
      </Page>
    </Document>
  );
  return Buffer.from(await renderToBuffer(pdf));
}
