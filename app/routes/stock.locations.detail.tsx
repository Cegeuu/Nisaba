import { useTranslation } from "react-i18next";
import { Form, Link, redirect, useNavigation, useSearchParams } from "react-router";
import { ArrowLeftRight, FilePlus, PackageMinus, PackagePlus, ShoppingBag, Undo2 } from "lucide-react";
import type { Route } from "./+types/stock.locations.detail";
import { Card, CsrfInput, Notice, PageHeader, TextField } from "~/components/ui";
import { Cover, useLocationName } from "~/components/stock";
import { StoreForm } from "~/components/LocationForm";
import { StatusBadge } from "~/components/StatusBadge";
import { requireAuth, requireMutation } from "~/server/session.server";
import { balances, coverUrl, getLocation, getStore, invoiceSales, otherLocationSchema, setLocationArchived, storeSchema, updateLocation } from "~/server/stock.server";
import { bpToPercentString } from "~/lib/stock";
import { listClients } from "~/server/clients.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { title } from "~/server/schema";
import { audit } from "~/server/audit.server";
import { formatDate, formatMoney } from "~/lib/format";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = ({ data }) => [{ title: data ? `${data.location.name} · Nisaba` : "Nisaba" }];

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAuth(request);
  const loc = await getLocation(params.id);
  if (!loc) throw new Response("Not found", { status: 404 });
  if (loc.kind === "store") {
    const [store, clients] = await Promise.all([getStore(loc.id), listClients()]);
    return {
      kind: "store" as const,
      location: loc,
      store: store!,
      clients: clients.filter((c) => c.kind === "company" || c.id === loc.clientId).map((c) => ({ id: c.id, name: c.name })),
    };
  }
  const [bal, titles] = await Promise.all([balances(db, { locationId: loc.id }), db.select().from(title)]);
  const byId = new Map(titles.map((x) => [x.id, x]));
  return {
    kind: "place" as const,
    location: loc,
    held: bal
      .map((b) => ({ titleId: b.titleId, name: byId.get(b.titleId)?.name ?? "", cover: coverUrl(byId.get(b.titleId)?.webshopSlug ?? null), quantity: b.quantity }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const loc = await getLocation(params.id);
  if (!loc) throw new Response("Not found", { status: 404 });
  const intent = form.get("intent");

  if (intent === "invoice") {
    const r = await db.transaction((tx) => invoiceSales(tx, loc.id, context.ip));
    if (!r.ok) return { problem: r.problem };
    return redirect(`/invoices/${r.documentId}`);
  }
  if (intent === "archive" || intent === "unarchive") {
    const ok = await db.transaction(async (tx) => {
      const ok = await setLocationArchived(tx, loc, intent === "archive");
      if (ok) await audit(tx, { action: "location.archived", entity: "location", entityId: loc.id, ip: context.ip, summary: { archived: intent === "archive" } });
      return ok;
    });
    return ok ? (intent === "archive" ? redirect("/stock") : { saved: true }) : { archiveBlocked: true };
  }
  const values = formObject(form);
  if (loc.kind === "store") {
    const parsed = storeSchema.safeParse(values);
    if (!parsed.success) return { errors: fieldErrors(parsed.error), values };
    const ok = await db.transaction(async (tx) => {
      const ok = await updateLocation(tx, loc, { name: parsed.data.name, clientId: parsed.data.clientId, commissionBp: parsed.data.commission });
      if (ok) await audit(tx, { action: "location.updated", entity: "location", entityId: loc.id, ip: context.ip });
      return ok;
    });
    return ok ? { saved: true } : { errors: { clientId: "client_required" }, values };
  }
  if (loc.kind === "home") return { saved: true };
  const parsed = otherLocationSchema.safeParse(values);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values };
  await db.transaction(async (tx) => {
    await updateLocation(tx, loc, { name: parsed.data.name });
    await audit(tx, { action: "location.updated", entity: "location", entityId: loc.id, ip: context.ip });
  });
  return { saved: true };
}

type ActionResult = {
  saved?: boolean;
  errors?: Record<string, string>;
  values?: Record<string, string>;
  problem?: string;
  archiveBlocked?: boolean;
};

export default function LocationDetail({ loaderData, actionData }: Route.ComponentProps) {
  return loaderData.kind === "store" ? (
    <StorePage data={loaderData} result={actionData as ActionResult | undefined} />
  ) : (
    <PlacePage data={loaderData} result={actionData as ActionResult | undefined} />
  );
}

function HeldList({ held, empty }: { held: { titleId: string; name: string; cover: string | null; quantity: number }[]; empty: string }) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const nf = new Intl.NumberFormat(lang === "nl" ? "nl-BE" : "en-BE");
  if (!held.length) return <p className="text-ink-muted">{empty}</p>;
  const total = held.reduce((a, h) => a + h.quantity, 0);
  return (
    <ul className="divide-y divide-line">
      {held.map((h) => (
        <li key={h.titleId} className="flex items-center justify-between gap-3 py-2">
          <Link to={`/stock/titles/${h.titleId}`} className="flex items-center gap-3 hover:underline">
            <Cover src={h.cover} alt="" size="sm" />
            <span className="font-medium">{h.name}</span>
          </Link>
          <span className="tabular font-semibold">{nf.format(h.quantity)}</span>
        </li>
      ))}
      <li className="flex justify-between pt-3 text-ink-muted">
        <span>{t("stock.titlePage.total")}</span>
        <span className="tabular font-semibold">{t("stock.copies", { count: total })}</span>
      </li>
    </ul>
  );
}

function DoneNotice() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const done = params.get("done");
  if (params.get("sold")) return <Notice tone="success">{t("stock.storePage.salesRecorded")}</Notice>;
  if (done && ["opening", "moved", "returned"].includes(done)) return <Notice tone="success">{t(`stock.done.${done}`)}</Notice>;
  return null;
}

function StorePage({ data, result }: { data: Extract<Route.ComponentProps["loaderData"], { kind: "store" }>; result?: ActionResult }) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const nav = useNavigation();
  const { location: loc, store, clients } = data;
  const pct = bpToPercentString(loc.commissionBp ?? 0, lang);
  const archived = !!loc.archivedAt;

  return (
    <div className="space-y-6">
      <PageHeader
        title={loc.name}
        eyebrow={`${t("stock.storePage.eyebrow")} · ${t("stock.commission")} ${pct}%`}
        action={
          !archived ? (
            <Link to={`/stock/move?reason=moved&to=${loc.id}`} className="btn btn-primary">
              <PackagePlus size={18} aria-hidden /> {t("stock.storePage.dropOff")}
            </Link>
          ) : undefined
        }
      />
      <DoneNotice />
      {result?.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}
      {result?.problem ? <Notice tone="danger">{t(`stock.problems.${result.problem}`)}</Notice> : null}
      {archived ? <Notice tone="warning">{t("stock.storePage.archivedNotice")}</Notice> : null}

      <Card className={store.toInvoiceCopies ? "border-gold" : ""}>
        <h2 className="text-heading">{t("stock.storePage.toInvoiceTitle")}</h2>
        {store.toInvoiceCopies === 0 ? (
          <p className="mt-2 text-ink-muted">{t("stock.storePage.toInvoiceEmpty")}</p>
        ) : (
          <>
            <ul className="mt-4 divide-y divide-line">
              {store.toInvoice.map((l) => (
                <li key={l.titleId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{l.name}</span>
                    <span className="text-ink-muted"> · {t("stock.storePage.perCopy", { price: formatMoney(l.unitCents, lang) })}</span>
                  </span>
                  <span className="tabular">
                    {l.quantity} × = <span className="font-semibold">{formatMoney(l.unitCents * l.quantity, lang)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-label text-ink-muted">{t("stock.storePage.invoiceExplain", { pct })}</p>
            <Form method="post" className="mt-4">
              <CsrfInput />
              <button type="submit" name="intent" value="invoice" className="btn btn-primary" disabled={nav.state !== "idle"}>
                <FilePlus size={18} aria-hidden /> {t("stock.storePage.invoiceButton", { count: store.toInvoiceCopies })} · {formatMoney(store.toInvoiceCents, lang)}
              </button>
            </Form>
          </>
        )}
      </Card>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading">{t("stock.storePage.heldTitle")}</h2>
          {!archived ? (
            <div className="flex flex-wrap gap-2">
              <Link to={`/stock/move?reason=sold&from=${loc.id}`} className="btn btn-secondary">
                <ShoppingBag size={18} aria-hidden /> {t("stock.storePage.recordSales")}
              </Link>
              <Link to={`/stock/move?reason=returned&from=${loc.id}`} className="btn btn-ghost">
                <Undo2 size={18} aria-hidden /> {t("stock.storePage.takeBack")}
              </Link>
              <Link to={`/stock/move?reason=sold&outright=${loc.id}`} className="btn btn-ghost">
                <ArrowLeftRight size={18} aria-hidden /> {t("stock.storePage.outright")}
              </Link>
            </div>
          ) : null}
        </div>
        <HeldList held={store.held} empty={t("stock.storePage.heldEmpty")} />
        {store.held.length === 0 && store.documents.length === 0 && !archived ? (
          <Link to={`/stock/move?reason=opening&to=${loc.id}`} className="link mt-3 inline-block">
            {t("stock.storePage.openingLink")}
          </Link>
        ) : null}
      </Card>

      <Card>
        <h2 className="text-heading mb-4">{t("stock.storePage.invoices", { client: store.client?.name ?? "" })}</h2>
        {store.documents.length === 0 ? (
          <p className="text-ink-muted">{t("stock.storePage.noInvoices")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {store.documents.map((doc) => (
              <li key={doc.id}>
                <Link to={`/invoices/${doc.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:underline">
                  <span>
                    <span className="font-medium">{doc.number ?? t("invoices.draft")}</span>
                    {doc.issueDate ? <span className="text-ink-muted"> · {formatDate(doc.issueDate, lang)}</span> : null}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular">{formatMoney(doc.totalCents, lang)}</span>
                    <StatusBadge status={doc.display} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading">{t("stock.storePage.details")}</h2>
          {store.client ? (
            <Link to={`/clients/${store.client.id}`} className="link">
              {t("stock.storePage.clientLink")}
            </Link>
          ) : null}
        </div>
        <StoreForm
          clients={clients}
          defaults={{
            clientId: result?.values?.clientId ?? loc.clientId,
            name: result?.values?.name ?? loc.name,
            commission: result?.values?.commission ?? bpToPercentString(loc.commissionBp ?? 0, lang),
          }}
          errors={result?.errors}
          submitLabel={t("stock.locationForm.save")}
        />
      </Card>

      <ArchiveCard archived={archived} blocked={result?.archiveBlocked} />
    </div>
  );
}

function ArchiveCard({ archived, blocked }: { archived: boolean; blocked?: boolean }) {
  const { t } = useTranslation();
  return (
    <Card>
      <Form method="post" className="flex flex-wrap items-center justify-between gap-3">
        <CsrfInput />
        <p className={`max-w-xl text-label ${blocked ? "text-danger" : "text-ink-muted"}`}>
          {blocked ? t("stock.locationForm.archiveBlocked") : t("stock.locationForm.archiveHint")}
        </p>
        <button type="submit" name="intent" value={archived ? "unarchive" : "archive"} className="btn btn-secondary">
          {archived ? t("stock.titleForm.unarchive") : t("stock.locationForm.archive")}
        </button>
      </Form>
    </Card>
  );
}

function PlacePage({ data, result }: { data: Extract<Route.ComponentProps["loaderData"], { kind: "place" }>; result?: ActionResult }) {
  const { t } = useTranslation();
  const locName = useLocationName();
  const { location: loc, held } = data;
  const isHome = loc.kind === "home";
  return (
    <div className="space-y-6">
      <PageHeader
        title={locName(loc)}
        eyebrow={t("stock.otherPage.eyebrow")}
        action={
          <Link to={`/stock/move?reason=received&to=${loc.id}`} className="btn btn-primary">
            <PackagePlus size={18} aria-hidden /> {t("stock.addStock")}
          </Link>
        }
      />
      {isHome ? <p className="-mt-4 max-w-2xl text-ink-muted">{t("stock.otherPage.homeIntro")}</p> : null}
      {result?.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading">{t("stock.titlePage.where")}</h2>
          <div className="flex flex-wrap gap-2">
            <Link to={`/stock/move?reason=moved&from=${loc.id}`} className="btn btn-secondary">
              <ArrowLeftRight size={18} aria-hidden /> {t("stock.storePage.dropOff")}
            </Link>
            <Link to={`/stock/move?reason=damaged&from=${loc.id}`} className="btn btn-ghost">
              <PackageMinus size={18} aria-hidden /> {t("stock.reason.damaged")}
            </Link>
            <Link to={`/stock/count?location=${loc.id}`} className="btn btn-ghost">
              {t("stock.count")}
            </Link>
          </div>
        </div>
        <HeldList held={held} empty={t("stock.storePage.heldEmpty")} />
      </Card>
      {!isHome ? (
        <>
          <Card>
            <Form method="post" className="flex flex-wrap items-end gap-3" noValidate>
              <CsrfInput />
              <TextField label={t("stock.locationForm.otherName")} name="name" defaultValue={result?.values?.name ?? loc.name} error={result?.errors?.name} className="min-w-64 flex-1" />
              <button type="submit" name="intent" value="save" className="btn btn-primary">
                {t("stock.locationForm.save")}
              </button>
            </Form>
          </Card>
          <ArchiveCard archived={!!loc.archivedAt} blocked={result?.archiveBlocked} />
        </>
      ) : null}
    </div>
  );
}
