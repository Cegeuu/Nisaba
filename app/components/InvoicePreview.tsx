// What the client will see: an on-screen version of the PDF.
import { useTranslation } from "react-i18next";
import { docText } from "~/i18n/doc-text";
import { formatDate, formatMoney, formatQuantity } from "~/lib/format";
import { formatEnterpriseNumber, formatIban, formatVatNumber } from "~/lib/identifiers";
import { formatStructuredRef } from "~/lib/structured-ref";
import type { VatGroup } from "~/lib/totals";

export interface PreviewParty {
  name: string;
  tradeName?: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  vatNumber: string | null;
  enterpriseNumber?: string | null;
  contactName?: string | null;
  iban?: string | null;
  email?: string | null;
}

export interface PreviewLine {
  description: string;
  quantityMilli: number;
  unitPriceCents: number;
  discountCents: number;
  netCents: number;
  rate: number;
}

export function InvoicePreview(props: {
  lang: "nl" | "en";
  kind: "invoice" | "credit_note";
  number: string | null;
  issueDate: string | null;
  supplyDate: string | null;
  dueDate: string | null;
  seller: PreviewParty | null;
  buyer: PreviewParty;
  lines: PreviewLine[];
  groups: VatGroup[];
  subtotalCents: number;
  totalCents: number;
  structuredRef: string | null;
  publicNote: string | null;
  original?: { number: string | null; issueDate: string | null } | null;
}) {
  const { t: ui } = useTranslation();
  const t = docText(props.lang);
  const money = (c: number) => formatMoney(c, props.lang);
  const isCredit = props.kind === "credit_note";
  const showVat = props.groups.some((g) => g.rate > 0);
  const mentions = [...new Set(props.groups.map((g) => g.category))]
    .filter((c): c is "E" | "AE" | "O" => c === "E" || c === "AE" || c === "O")
    .map((c) => t.mentions[c]);
  const s = props.seller;

  return (
    <article className="tabular rounded-lg border border-line bg-white p-6 text-[13px] leading-snug text-[#231c16] shadow-card" aria-label={ui("invoices.preview")}>
      <div className="flex justify-between gap-4">
        <div>
          <p className="font-display text-xl text-[#21407e]">{s ? s.tradeName || s.name : ui("invoices.previewNoBusiness")}</p>
          {s ? (
            <p className="text-[#6a5d50]">
              {s.street}
              <br />
              {s.postalCode} {s.city}
            </p>
          ) : null}
        </div>
        <div className="text-right">
          <p className="font-display text-2xl">{isCredit ? t.creditNote : t.invoice}</p>
          <p className="mt-1">
            <span className="text-[#6a5d50]">{t.number}</span> <strong>{props.number ?? ui("invoices.numberAtIssue")}</strong>
          </p>
          <p>
            <span className="text-[#6a5d50]">{t.issueDate}</span> {props.issueDate ? formatDate(props.issueDate, props.lang) : ui("invoices.dateAtIssue")}
          </p>
          {props.supplyDate && props.supplyDate !== props.issueDate ? (
            <p>
              <span className="text-[#6a5d50]">{t.supplyDate}</span> {formatDate(props.supplyDate, props.lang)}
            </p>
          ) : null}
          {!isCredit && props.dueDate ? (
            <p>
              <span className="text-[#6a5d50]">{t.dueDate}</span> {formatDate(props.dueDate, props.lang)}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-md bg-[#f6f1e7] p-3">
          <p className="text-[10px] uppercase tracking-wide text-[#6a5d50]">{t.from}</p>
          {s ? (
            <>
              <p className="font-semibold">{s.name}</p>
              {s.vatNumber ? <p>{t.vatNumber}: BE {formatEnterpriseNumber(s.vatNumber.slice(2))}</p> : null}
            </>
          ) : null}
        </div>
        <div className="rounded-md bg-[#f6f1e7] p-3">
          <p className="text-[10px] uppercase tracking-wide text-[#6a5d50]">{t.billedTo}</p>
          <p className="font-semibold">{props.buyer.name}</p>
          {props.buyer.contactName ? <p>{props.buyer.contactName}</p> : null}
          <p>{props.buyer.street}</p>
          <p>
            {props.buyer.postalCode} {props.buyer.city}
            {props.buyer.country !== "BE" ? `, ${props.buyer.country}` : ""}
          </p>
          {props.buyer.vatNumber ? <p>{t.vatNumber}: {formatVatNumber(props.buyer.vatNumber)}</p> : null}
        </div>
      </div>

      {isCredit && props.original?.number && props.original.issueDate ? (
        <p className="mt-4">{t.creditsInvoice(props.original.number, props.original.issueDate)}</p>
      ) : null}

      <table className="mt-5 w-full">
        <thead>
          <tr className="border-b border-[#231c16] text-left text-[10px] uppercase tracking-wide text-[#6a5d50]">
            <th className="py-1 font-medium">{t.description}</th>
            <th className="py-1 pl-3 text-right font-medium">{t.quantity}</th>
            <th className="py-1 pl-3 text-right font-medium">{t.unitPrice}</th>
            {showVat ? <th className="py-1 pl-3 text-right font-medium">{t.vat}</th> : null}
            <th className="py-1 pl-3 text-right font-medium">{t.amount}</th>
          </tr>
        </thead>
        <tbody>
          {props.lines.map((l, i) => (
            <tr key={i} className="border-b border-[#d9cebd] align-top">
              <td className="py-1.5 pr-2">
                {l.description || "…"}
                {l.discountCents ? <span className="block text-[#6a5d50]">{t.discount}: − {money(l.discountCents)}</span> : null}
              </td>
              <td className="whitespace-nowrap py-1.5 pl-3 text-right">{formatQuantity(l.quantityMilli, props.lang)}</td>
              <td className="whitespace-nowrap py-1.5 pl-3 text-right">{money(l.unitPriceCents)}</td>
              {showVat ? <td className="whitespace-nowrap py-1.5 pl-3 text-right">{l.rate}%</td> : null}
              <td className="whitespace-nowrap py-1.5 pl-3 text-right">{money(l.netCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ml-auto mt-3 w-60">
        <div className="flex justify-between">
          <span className="text-[#6a5d50]">{t.subtotal}</span>
          <span>{money(props.subtotalCents)}</span>
        </div>
        {props.groups.map((g) => (
          <div key={`${g.category}${g.rate}`} className="flex justify-between">
            <span className="text-[#6a5d50]">{t.vatAt(g.rate)}</span>
            <span>{money(g.vatCents)}</span>
          </div>
        ))}
        <div className="mt-1 flex justify-between border-t border-[#231c16] pt-1 text-base font-semibold">
          <span>{isCredit ? t.totalCredit : t.total}</span>
          <span>{money(props.totalCents)}</span>
        </div>
      </div>

      {mentions.map((m) => (
        <p key={m} className="mt-4 rounded bg-[#dfe5f1] px-2 py-1.5">
          {m}
        </p>
      ))}
      {props.publicNote ? <p className="mt-3 whitespace-pre-line">{props.publicNote}</p> : null}
      {!isCredit && s?.iban ? (
        <div className="mt-4 rounded-md border border-[#d9cebd] p-3">
          {props.dueDate ? <p className="font-semibold">{t.payBy(props.dueDate)}</p> : null}
          <p>
            <span className="text-[#6a5d50]">{t.payTo}</span> <strong>{formatIban(s.iban)}</strong>
          </p>
          <p>
            <span className="text-[#6a5d50]">{t.reference}</span>{" "}
            <strong>{props.structuredRef ? formatStructuredRef(props.structuredRef) : ui("invoices.refAtIssue")}</strong>
          </p>
        </div>
      ) : null}
    </article>
  );
}
