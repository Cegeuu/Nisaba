import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, Link, redirect, useNavigation } from "react-router";
import { Download, FileMinus, Plus, Send, Trash2, Wallet } from "lucide-react";
import type { Route } from "./+types/invoices.detail";
import { Badge, Card, CsrfInput, Notice, PageHeader, SelectField, TextAreaField, TextField } from "~/components/ui";
import { StatusBadge } from "~/components/StatusBadge";
import { StepUpPrompt } from "~/components/StepUp";
import { InvoicePreview, type PreviewParty } from "~/components/InvoicePreview";
import { hasFreshAuth, requireAuth, requireMutation } from "~/server/session.server";
import {
  createCreditNote,
  deleteDraft,
  displayStatus,
  draftSchema,
  getDocument,
  issueDocument,
  linesFromForm,
  paymentSchema,
  recordPayment,
  saveDraft,
} from "~/server/invoices.server";
import { getBusiness, sellerSnapshot } from "~/server/business.server";
import { clientSnapshot, listClients } from "~/server/clients.server";
import { defaultChannel, sendDocument } from "~/server/delivery.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { env } from "~/server/env.server";
import { getPeppolProvider } from "~/server/peppol.server";
import { computeTotals } from "~/lib/totals";
import { decideLineVat, type VatRegime } from "~/lib/vat-rules";
import { parseEuroToCents, parseQuantityToMilli } from "~/lib/money";
import { centsToInput, formatDate, formatDateTime, formatMoney, milliToInput } from "~/lib/format";
import { todayInBrussels } from "~/lib/dates";
import { useRootData } from "~/root";
import { salesForDocument } from "~/server/stock.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAuth(request);
  const detail = await getDocument(params.id);
  if (!detail || !detail.client) throw new Response("Not found", { status: 404 });
  const business = await getBusiness();
  const isDraft = detail.doc.status === "draft";
  const clients = isDraft ? (await listClients()).map((c) => ({ id: c.id, name: c.name, kind: c.kind, country: c.country, vatNumber: c.vatNumber, snapshot: clientSnapshot(c) })) : [];
  return {
    doc: detail.doc,
    lines: detail.lines,
    payments: detail.payments,
    deliveries: detail.deliveries,
    credits: detail.credits,
    original: detail.original,
    paidCents: detail.paidCents,
    creditedCents: detail.creditedCents,
    status: displayStatus(detail.doc, detail.paidCents, detail.creditedCents),
    client: { id: detail.client.id, name: detail.client.name, kind: detail.client.kind, country: detail.client.country, vatNumber: detail.client.vatNumber, email: detail.client.email, snapshot: clientSnapshot(detail.client) },
    clients,
    seller: business ? sellerSnapshot(business) : null,
    regime: (business?.vatRegime ?? "exempt_small") as VatRegime,
    terms: detail.client.paymentTermsDays ?? business?.paymentTermsDays ?? 30,
    channel: defaultChannel(detail.client),
    peppolDirect: getPeppolProvider(env().peppolProvider).sendsDirectly,
    mailConfigured: !!env().smtp,
    today: todayInBrussels(),
    sales: await salesForDocument(detail.doc.id),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { form, session } = await requireMutation(request);
  const intent = String(form.get("intent"));
  const ip = context.ip;
  const id = params.id;

  if (intent === "save" || intent === "issue") {
    const raw = { ...formObject(form), lines: linesFromForm(form) };
    const parsed = draftSchema.safeParse(raw);
    if (!parsed.success) return { intent, errors: fieldErrors(parsed.error) };
    const saved = await db.transaction((tx) => saveDraft(tx, id, parsed.data));
    if (!saved) throw new Response("Not found", { status: 404 });
    if (intent === "save") return { intent, saved: true };
    // Issuing makes a legal document: ask for a fresh passkey touch.
    if (!hasFreshAuth(session)) return { intent, needsReauth: true };
    const result = await db.transaction((tx) => issueDocument(tx, id, ip));
    if (!result.ok) return { intent, problems: "problems" in result ? result.problems : ["not_found"] };
    return redirect(`/invoices/${id}?issued=1`);
  }

  if (intent === "delete") {
    await db.transaction(async (tx) => {
      if (await deleteDraft(tx, id)) await audit(tx, { action: "invoice.draft_deleted", entity: "document", entityId: id, ip });
    });
    return redirect("/invoices");
  }

  if (intent === "send") {
    if (!hasFreshAuth(session)) return { intent, needsReauth: true };
    const channel = form.get("channel") === "peppol" ? "peppol" : "email";
    const outcome = await sendDocument(id, { channel, to: String(form.get("to") ?? "").slice(0, 254) || null, message: String(form.get("message") ?? "").slice(0, 5000) || null }, ip);
    return { intent, outcome };
  }

  if (intent === "payment") {
    const parsed = paymentSchema.safeParse(formObject(form));
    if (!parsed.success) return { intent, errors: fieldErrors(parsed.error) };
    await db.transaction((tx) => recordPayment(tx, id, parsed.data, ip));
    return { intent, saved: true };
  }

  if (intent === "credit") {
    const cn = await db.transaction(async (tx) => {
      const cn = await createCreditNote(tx, id);
      if (cn) await audit(tx, { action: "credit_note.draft_created", entity: "document", entityId: cn, ip, summary: { for: id } });
      return cn;
    });
    if (!cn) throw new Response("Not found", { status: 404 });
    return redirect(`/invoices/${cn}`);
  }

  return { intent, error: "unknown" };
}

type ActionResult = {
  intent?: string;
  saved?: boolean;
  needsReauth?: boolean;
  errors?: Record<string, string>;
  problems?: string[];
  outcome?: { ok: boolean; error?: string; channel?: string; accountableCopy?: string };
};

export default function InvoiceDetail({ loaderData, actionData }: Route.ComponentProps) {
  return loaderData.doc.status === "draft" ? (
    <DraftEditor data={loaderData} result={actionData as ActionResult | undefined} />
  ) : (
    <IssuedView data={loaderData} result={actionData as ActionResult | undefined} />
  );
}

type Data = Route.ComponentProps["loaderData"];

/** Which sold copies (from which shop) this invoice settles. */
function SalesNote({ sales }: { sales: Data["sales"] }) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  if (!sales.length) return null;
  const byTitle = new Map<string, number>();
  for (const s of sales) byTitle.set(s.titleName, (byTitle.get(s.titleName) ?? 0) + s.quantity);
  const places = [...new Set(sales.map((s) => (s.locationKind === "home" ? t("stock.home") : s.locationName)))];
  return (
    <p className="-mt-4 mb-6 text-label text-ink-muted">
      {t("stock.invoiceSales")}: {[...byTitle].map(([name, q]) => `${q} × ${name}`).join(", ")} · {places.join(", ")} · {formatDate(sales[0]!.date, lang)}
    </p>
  );
}

interface EditLine {
  key: number;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  supplyKind: "goods" | "services";
  vatRate: string;
}

let lineKey = 0;
const emptyLine = (): EditLine => ({ key: ++lineKey, description: "", quantity: "1", unitPrice: "", discount: "", supplyKind: "services", vatRate: "21" });

function DraftEditor({ data, result }: { data: Data; result?: ActionResult }) {
  const { t } = useTranslation();
  const nav = useNavigation();
  const formRef = useRef<HTMLFormElement>(null);
  const isCredit = data.doc.docType === "credit_note";
  const [clientId, setClientId] = useState(data.client.id);
  const [language, setLanguage] = useState<"nl" | "en">(data.doc.language);
  const [note, setNote] = useState(data.doc.publicNote ?? "");
  const [supplyDate, setSupplyDate] = useState(data.doc.supplyDate ?? "");
  const [lines, setLines] = useState<EditLine[]>(() =>
    data.lines.length
      ? data.lines.map((l) => ({
          key: ++lineKey,
          description: l.description,
          quantity: milliToInput(l.quantityMilli),
          unitPrice: centsToInput(l.unitPriceCents),
          discount: l.discountCents ? centsToInput(l.discountCents) : "",
          supplyKind: l.supplyKind,
          vatRate: String(l.vatRate),
        }))
      : [emptyLine()],
  );
  const client = useMemo(() => data.clients.find((c) => c.id === clientId) ?? { ...data.client, snapshot: data.client.snapshot }, [data.clients, data.client, clientId]);

  const preview = useMemo(() => {
    const parsed = lines.map((l) => ({
      description: l.description,
      quantityMilli: parseQuantityToMilli(l.quantity) ?? 0,
      unitPriceCents: parseEuroToCents(l.unitPrice) ?? 0,
      discountCents: parseEuroToCents(l.discount) ?? 0,
      decision: decideLineVat(data.regime, client, l.supplyKind, Number(l.vatRate)),
    }));
    const totals = computeTotals(
      parsed.map((p) => ({
        quantityMilli: p.quantityMilli,
        unitPriceCents: p.unitPriceCents,
        discountCents: p.discountCents,
        category: p.decision.ok ? p.decision.treatment.category : "E",
        rate: p.decision.ok ? p.decision.treatment.rate : 0,
      })),
    );
    const unsupported = parsed.find((p) => !p.decision.ok);
    return {
      totals,
      lines: parsed.map((p, i) => ({ ...p, netCents: totals.lineNets[i] ?? 0, rate: p.decision.ok ? p.decision.treatment.rate : 0 })),
      unsupported: unsupported && !unsupported.decision.ok ? unsupported.decision.reason : null,
    };
  }, [lines, client, data.regime]);

  const update = (key: number, patch: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const errors = result?.errors ?? {};
  const busy = nav.state !== "idle";

  return (
    <div>
      <PageHeader
        title={isCredit ? t("invoices.newCreditNote") : t("invoices.draftTitle")}
        eyebrow={t("invoices.title")}
        action={<StatusBadge status="draft" />}
      />
      <SalesNote sales={data.sales} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
        <Form method="post" ref={formRef} className="space-y-6" noValidate>
          <CsrfInput />
          <Card>
            <div className="grid gap-4 md:grid-cols-2">
              {isCredit ? (
                <>
                  <input type="hidden" name="clientId" value={clientId} />
                  <p className="md:col-span-2">
                    {t("invoices.creditFor", { number: data.original?.number ?? "", client: data.client.name })}
                  </p>
                </>
              ) : (
                <SelectField label={t("invoices.client")} name="clientId" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                  {data.clients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </SelectField>
              )}
              <SelectField label={t("invoices.language")} name="language" value={language} onChange={(e) => setLanguage(e.target.value as "nl" | "en")}>
                <option value="nl">Nederlands</option>
                <option value="en">English</option>
              </SelectField>
              <TextField label={t("invoices.supplyDate")} name="supplyDate" type="date" value={supplyDate} onChange={(e) => setSupplyDate(e.target.value)} error={errors.supplyDate} hint={t("invoices.supplyDateHint")} />
              <TextField label={t("invoices.buyerReference")} name="buyerReference" defaultValue={data.doc.buyerReference ?? ""} hint={t("invoices.buyerReferenceHint")} maxLength={100} />
            </div>
          </Card>

          <Card>
            <h2 className="text-title font-semibold">{t("invoices.lines")}</h2>
            <div className="mt-4 space-y-4">
              {lines.map((l, i) => (
                <fieldset key={l.key} className="rounded-md border border-line p-3 md:p-4">
                  <legend className="sr-only">{t("invoices.lineN", { n: i + 1 })}</legend>
                  <div className="grid gap-3 md:grid-cols-12">
                    <TextField className="md:col-span-12" label={t("invoices.description")} name={`lines[${i}][description]`} value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} error={errors[`lines.${i}.description`]} placeholder={t("invoices.descriptionPlaceholder")} maxLength={500} />
                    <TextField className="md:col-span-2" label={t("invoices.quantity")} name={`lines[${i}][quantity]`} inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} error={errors[`lines.${i}.quantity`]} />
                    <TextField className="md:col-span-3" label={t("invoices.unitPrice")} name={`lines[${i}][unitPrice]`} inputMode="decimal" value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value })} error={errors[`lines.${i}.unitPrice`]} placeholder="0,00" />
                    <TextField className="md:col-span-2" label={t("invoices.discount")} name={`lines[${i}][discount]`} inputMode="decimal" value={l.discount} onChange={(e) => update(l.key, { discount: e.target.value })} error={errors[`lines.${i}.discount`]} placeholder="0,00" />
                    <SelectField className="md:col-span-3" label={t("invoices.supplyKind")} name={`lines[${i}][supplyKind]`} value={l.supplyKind} onChange={(e) => { const k = e.target.value as "goods" | "services"; update(l.key, { supplyKind: k, vatRate: k === "goods" ? "6" : "21" }); }}>
                      <option value="services">{t("invoices.services")}</option>
                      <option value="goods">{t("invoices.goods")}</option>
                    </SelectField>
                    <SelectField className="md:col-span-2" label={t("invoices.normalRate")} name={`lines[${i}][vatRate]`} value={l.vatRate} onChange={(e) => update(l.key, { vatRate: e.target.value })}>
                      {["0", "6", "12", "21"].map((r) => (
                        <option key={r} value={r}>{r}%</option>
                      ))}
                    </SelectField>
                  </div>
                  {lines.length > 1 ? (
                    <button type="button" className="btn btn-ghost mt-2" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      <Trash2 size={16} aria-hidden /> {t("invoices.removeLine")}
                    </button>
                  ) : null}
                </fieldset>
              ))}
            </div>
            <button type="button" className="btn btn-secondary mt-4" onClick={() => setLines((ls) => [...ls, emptyLine()])}>
              <Plus size={18} aria-hidden /> {t("invoices.addLine")}
            </button>
            {data.regime === "exempt_small" ? <p className="mt-3 text-caption text-ink-muted">{t("invoices.exemptHint")}</p> : null}
          </Card>

          <Card>
            <TextAreaField label={t("invoices.publicNote")} name="publicNote" value={note} onChange={(e) => setNote(e.target.value)} hint={t("invoices.publicNoteHint")} maxLength={1000} />
          </Card>

          {preview.unsupported ? <Notice tone="warning">{t(`problems.${preview.unsupported}`)}</Notice> : null}
          {result?.problems?.length ? (
            <Notice tone="danger">
              <p className="font-semibold">{t("invoices.cannotIssue")}</p>
              <ul className="mt-1 list-disc pl-5">
                {result.problems.map((p) => (
                  <li key={p}>{t(`problems.${p}`)}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          {result?.saved ? <Notice tone="success">{t("invoices.draftSaved")}</Notice> : null}
          {result?.errors ? <Notice tone="danger">{t("common.fixErrors")}</Notice> : null}
          {result?.needsReauth ? <StepUpPrompt formRef={formRef} /> : null}

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" name="intent" value="issue" data-default-submit className="btn btn-primary" disabled={busy}>
              {isCredit ? t("invoices.issueCredit") : t("invoices.issue")}
            </button>
            <button type="submit" name="intent" value="save" className="btn btn-secondary" disabled={busy}>
              {t("invoices.saveDraft")}
            </button>
            <button type="submit" name="intent" value="delete" className="btn btn-ghost" disabled={busy} formNoValidate>
              <Trash2 size={16} aria-hidden /> {t("invoices.deleteDraft")}
            </button>
          </div>
          <p className="text-caption text-ink-muted">{t("invoices.issueExplain", { days: data.terms })}</p>
        </Form>

        <aside className="xl:sticky xl:top-8 xl:self-start">
          <p className="eyebrow mb-2">{t("invoices.preview")}</p>
          <InvoicePreview
            lang={language}
            kind={data.doc.docType}
            number={null}
            issueDate={null}
            supplyDate={supplyDate || null}
            dueDate={null}
            seller={data.seller as PreviewParty | null}
            buyer={client.snapshot as PreviewParty}
            lines={preview.lines}
            groups={preview.totals.groups}
            subtotalCents={preview.totals.subtotalCents}
            totalCents={preview.totals.totalCents}
            structuredRef={null}
            publicNote={note || null}
            original={data.original}
          />
        </aside>
      </div>
    </div>
  );
}

function IssuedView({ data, result }: { data: Data; result?: ActionResult }) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const nav = useNavigation();
  const sendRef = useRef<HTMLFormElement>(null);
  const { doc } = data;
  const isCredit = doc.docType === "credit_note";
  const [channel, setChannel] = useState<"peppol" | "email">(data.channel);
  const outstanding = Math.max(0, doc.totalCents - data.paidCents - data.creditedCents);
  const groups = useMemo(() => {
    const map = new Map<string, { category: "S" | "E" | "AE" | "O" | "Z"; rate: number; taxableCents: number; vatCents: number }>();
    for (const l of data.lines) {
      const cat = l.vatCategory ?? "E";
      const key = `${cat}${l.appliedVatRate}`;
      const g = map.get(key) ?? { category: cat, rate: l.appliedVatRate ?? 0, taxableCents: 0, vatCents: 0 };
      g.taxableCents += l.netCents;
      map.set(key, g);
    }
    const arr = [...map.values()];
    // VAT per group as stored on the document total (single group in practice).
    if (arr.length === 1) arr[0]!.vatCents = doc.vatCents;
    return arr;
  }, [data.lines, doc.vatCents]);
  const sent = data.deliveries.some((d) => d.status === "sent" || d.status === "manual");
  const outcome = result?.intent === "send" ? result.outcome : undefined;

  return (
    <div>
      <PageHeader
        title={`${isCredit ? t("invoices.creditNote") : t("invoices.invoice")} ${doc.number}`}
        eyebrow={data.client.name}
        action={<StatusBadge status={data.status} />}
      />
      <SalesNote sales={data.sales} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
        <div className="space-y-6">
          <Card>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="eyebrow">{t("invoices.amount")}</p>
                <p className="tabular text-figure font-semibold">{formatMoney(doc.totalCents, lang)}</p>
              </div>
              {!isCredit ? (
                <>
                  <div>
                    <p className="eyebrow">{t("invoices.outstanding")}</p>
                    <p className={`tabular text-figure font-semibold ${data.status === "overdue" ? "text-danger" : ""}`}>{formatMoney(outstanding, lang)}</p>
                  </div>
                  <div>
                    <p className="eyebrow">{t("invoices.due")}</p>
                    <p className="text-title">{formatDate(doc.dueDate, lang)}</p>
                  </div>
                </>
              ) : null}
            </div>
            <div className="mt-6 flex flex-wrap gap-2">
              <a href={`/invoices/${doc.id}/file/pdf`} className="btn btn-secondary" download>
                <Download size={16} aria-hidden /> PDF
              </a>
              <a href={`/invoices/${doc.id}/file/ubl`} className="btn btn-secondary" download>
                <Download size={16} aria-hidden /> {t("invoices.ubl")}
              </a>
            </div>
            <p className="mt-3 text-caption text-ink-muted">{t("invoices.lockedExplain")}</p>
          </Card>

          <Card>
            <h2 className="text-heading">{sent ? t("invoices.sendAgain") : t("invoices.send")}</h2>
            <Form method="post" ref={sendRef} className="mt-4 space-y-4">
              <CsrfInput />
              <input type="hidden" name="intent" value="send" />
              <SelectField label={t("invoices.channel")} name="channel" value={channel} onChange={(e) => setChannel(e.target.value as "peppol" | "email")} hint={t(`invoices.channelHint.${data.channel}`)}>
                <option value="peppol" disabled={!data.client.snapshot.peppolId}>{t("channel.peppol")}</option>
                <option value="email">{t("channel.email")}</option>
              </SelectField>
              {channel === "peppol" && !data.peppolDirect ? <Notice tone="info">{t("invoices.peppolManual")}</Notice> : null}
              {channel === "email" ? (
                <>
                  <TextField label={t("invoices.emailTo")} name="to" type="email" defaultValue={data.client.email ?? ""} />
                  <TextAreaField label={t("invoices.emailMessage")} name="message" placeholder={t("invoices.emailMessagePlaceholder")} />
                  {!data.mailConfigured ? <Notice tone="warning">{t("invoices.mailNotConfigured")}</Notice> : null}
                </>
              ) : null}
              {result?.intent === "send" && result.needsReauth ? <StepUpPrompt formRef={sendRef} /> : null}
              {outcome?.ok ? (
                <Notice tone="success">
                  {t(`invoices.sentVia.${outcome.channel}`)}
                  {outcome.accountableCopy === "sent" ? ` ${t("invoices.accountableCopySent")}` : ""}
                  {outcome.accountableCopy === "failed" ? ` ${t("invoices.accountableCopyFailed")}` : ""}
                </Notice>
              ) : outcome ? (
                <Notice tone="danger">{t(`sendErrors.${outcome.error}`)}</Notice>
              ) : null}
              <button type="submit" className="btn btn-primary" disabled={nav.state !== "idle"}>
                <Send size={16} aria-hidden /> {t("invoices.sendButton")}
              </button>
            </Form>
            {data.deliveries.length ? (
              <ul className="mt-6 divide-y divide-line text-label">
                {data.deliveries.map((d) => (
                  <li key={d.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>
                      {t(`deliveryChannel.${d.channel}`)} · {d.recipient}
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge tone={d.status === "sent" ? "success" : d.status === "failed" ? "danger" : "gold"}>{t(`deliveryStatus.${d.status}`)}</Badge>
                      <span className="text-ink-muted">{formatDateTime(d.createdAt, lang)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {!isCredit ? (
            <Card>
              <h2 className="text-heading">{t("invoices.payments")}</h2>
              {data.payments.length ? (
                <ul className="mt-3 divide-y divide-line">
                  {data.payments.map((p) => (
                    <li key={p.id} className="flex justify-between py-2">
                      <span>{formatDate(p.paidOn, lang)} · {t(`paymentMethod.${p.method}`)}</span>
                      <span className="tabular">{formatMoney(p.amountCents, lang)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-ink-muted">{t("invoices.noPayments")}</p>
              )}
              {outstanding > 0 ? (
                <Form method="post" className="mt-4 grid gap-3 md:grid-cols-4 md:items-end">
                  <CsrfInput />
                  <input type="hidden" name="intent" value="payment" />
                  <TextField label={t("invoices.paidAmount")} name="amount" inputMode="decimal" defaultValue={centsToInput(outstanding)} error={result?.intent === "payment" ? result.errors?.amount : null} />
                  <TextField label={t("invoices.paidOn")} name="paidOn" type="date" defaultValue={data.today} error={result?.intent === "payment" ? result.errors?.paidOn : null} />
                  <SelectField label={t("invoices.method")} name="method" defaultValue="transfer">
                    {(["transfer", "cash", "card", "other"] as const).map((m) => (
                      <option key={m} value={m}>{t(`paymentMethod.${m}`)}</option>
                    ))}
                  </SelectField>
                  <button type="submit" className="btn btn-primary">
                    <Wallet size={16} aria-hidden /> {t("invoices.markPaid")}
                  </button>
                </Form>
              ) : null}
            </Card>
          ) : null}

          {!isCredit ? (
            <Card>
              <h2 className="text-heading">{t("invoices.mistake")}</h2>
              <p className="mt-1 text-ink-muted">{t("invoices.mistakeBody")}</p>
              {data.credits.length ? (
                <ul className="mt-3">
                  {data.credits.map((c) => (
                    <li key={c.id}>
                      <Link to={`/invoices/${c.id}`} className="link">{c.number ?? t("invoices.creditDraft")}</Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Form method="post" className="mt-4">
                <CsrfInput />
                <input type="hidden" name="intent" value="credit" />
                <button type="submit" className="btn btn-secondary">
                  <FileMinus size={16} aria-hidden /> {t("invoices.makeCredit")}
                </button>
              </Form>
            </Card>
          ) : data.original ? (
            <p>
              <Link to={`/invoices/${data.original.id}`} className="link">{t("invoices.viewOriginal", { number: data.original.number })}</Link>
            </p>
          ) : null}
        </div>

        <aside className="xl:sticky xl:top-8 xl:self-start">
          <InvoicePreview
            lang={doc.language}
            kind={doc.docType}
            number={doc.number}
            issueDate={doc.issueDate}
            supplyDate={doc.supplyDate}
            dueDate={doc.dueDate}
            seller={doc.sellerSnapshot as PreviewParty}
            buyer={doc.clientSnapshot as PreviewParty}
            lines={data.lines.map((l) => ({ description: l.description, quantityMilli: l.quantityMilli, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents, netCents: l.netCents, rate: l.appliedVatRate ?? 0 }))}
            groups={groups}
            subtotalCents={doc.subtotalCents}
            totalCents={doc.totalCents}
            structuredRef={doc.structuredRef}
            publicNote={doc.publicNote}
            original={data.original}
          />
        </aside>
      </div>
    </div>
  );
}
