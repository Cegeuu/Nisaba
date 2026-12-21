import { useTranslation } from "react-i18next";
import { Form, Link, useSubmit } from "react-router";
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from "lucide-react";
import type { Route } from "./+types/stock.titles.detail";
import { Badge, Card, CsrfInput, Notice, PageHeader } from "~/components/ui";
import { Cover, TitleForm, useLocationName } from "~/components/stock";
import { requireAuth, requireMutation } from "~/server/session.server";
import {
  coverUrl,
  getTitle,
  isUuid,
  listLocations,
  setTitleArchived,
  slugTaken,
  stockOverview,
  titleHistory,
  titleSchema,
  updateTitle,
} from "~/server/stock.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { formatDate, formatMoney } from "~/lib/format";
import { formatIsbn13 } from "~/lib/identifiers";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = ({ data }) => [{ title: data ? `${data.title.name} · Nisaba` : "Nisaba" }];

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAuth(request);
  const t = await getTitle(params.id);
  if (!t) throw new Response("Not found", { status: 404 });
  const filter = new URL(request.url).searchParams.get("location");
  const locationId = isUuid(filter) ? filter : null;
  const [{ titles }, locations, history] = await Promise.all([stockOverview(), listLocations({ includeArchived: true }), titleHistory(t.id, locationId)]);
  const card = titles.find((x) => x.id === t.id)!;
  return {
    title: t,
    cover: coverUrl(t.webshopSlug),
    card,
    locations: locations.map((l) => ({ id: l.id, kind: l.kind, name: l.name })),
    history,
    locationId,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const current = await getTitle(params.id);
  if (!current) throw new Response("Not found", { status: 404 });
  const intent = form.get("intent");
  if (intent === "archive" || intent === "unarchive") {
    await db.transaction(async (tx) => {
      await setTitleArchived(tx, current.id, intent === "archive");
      await audit(tx, { action: "title.archived", entity: "title", entityId: current.id, ip: context.ip, summary: { archived: intent === "archive" } });
    });
    return { saved: true };
  }
  const values = formObject(form);
  const parsed = titleSchema.safeParse(values);
  const errors = parsed.success ? {} : fieldErrors(parsed.error);
  if (parsed.success && parsed.data.webshopSlug && (await slugTaken(parsed.data.webshopSlug, current.id))) errors.webshopSlug = "slug_taken";
  if (!parsed.success || Object.keys(errors).length) return { errors, values };
  await db.transaction(async (tx) => {
    await updateTitle(tx, current.id, parsed.data);
    await audit(tx, { action: "title.updated", entity: "title", entityId: current.id, ip: context.ip });
  });
  return { saved: true };
}

export default function TitleDetail({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const locName = useLocationName();
  const submit = useSubmit();
  const { title: book, cover, card, locations, history, locationId } = loaderData;
  const result = actionData as { saved?: boolean; errors?: Record<string, string>; values?: Record<string, string> } | undefined;
  const locById = new Map(locations.map((l) => [l.id, l]));
  const nf = new Intl.NumberFormat(lang === "nl" ? "nl-BE" : "en-BE");

  return (
    <div className="space-y-6">
      <PageHeader
        title={book.name}
        eyebrow={t("stock.title")}
        action={
          !book.archivedAt ? (
            <Link to={`/stock/move?reason=received&title=${book.id}`} className="btn btn-primary">
              {t("stock.addStock")}
            </Link>
          ) : undefined
        }
      />
      {result?.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}
      {book.archivedAt ? <Notice tone="warning">{t("stock.archived")}</Notice> : null}

      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        <Cover src={cover} alt={book.name} size="lg" />
        <Card>
          <h2 className="text-heading">{t("stock.titlePage.where")}</h2>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {card.perLocation.map((p) => (
              <div key={p.locationId}>
                <dt className="text-label text-ink-muted">{locName(p)}</dt>
                <dd className="tabular text-[22px] font-semibold">{nf.format(p.quantity)}</dd>
              </div>
            ))}
            <div>
              <dt className="text-label text-ink-muted">{t("stock.sold")}</dt>
              <dd className="tabular text-[22px] font-semibold">{nf.format(card.sold)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-label text-ink-muted">
            {formatMoney(book.retailPriceCents, lang)}
            {book.isbn ? ` · ISBN ${formatIsbn13(book.isbn)}` : ""}
            {book.format ? ` · ${book.format}` : ""}
          </p>
          {card.low ? (
            <p className="mt-2">
              <Badge tone="danger">{t("stock.low")}</Badge>
            </p>
          ) : null}
        </Card>
      </div>

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-heading">{t("stock.titlePage.history")}</h2>
          <Form method="get" className="flex items-center gap-2">
            <label htmlFor="location" className="text-label text-ink-muted">
              {t("stock.titlePage.filter")}
            </label>
            <select id="location" name="location" className="input w-auto" defaultValue={locationId ?? ""} onChange={(e) => submit(e.currentTarget.form)}>
              <option value="">{t("stock.titlePage.allLocations")}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {locName(l)}
                </option>
              ))}
            </select>
            <noscript>
              <button type="submit" className="btn btn-secondary">
                {t("stock.titlePage.filter")}
              </button>
            </noscript>
          </Form>
        </div>
        {history.length === 0 ? (
          <Card>
            <p className="text-ink-muted">{t("stock.titlePage.noHistory")}</p>
          </Card>
        ) : (
          <ul className="card divide-y divide-line">
            {history.map((m) => {
              const from = m.fromLocationId ? locById.get(m.fromLocationId) : null;
              const to = m.toLocationId ? locById.get(m.toLocationId) : null;
              const Icon = from && to ? ArrowLeftRight : to ? ArrowDownLeft : ArrowUpRight;
              const sign = locationId ? (m.toLocationId === locationId ? "+" : "−") : from && to ? "" : to ? "+" : "−";
              return (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="flex items-center gap-3">
                    <Icon size={18} className={to && !from ? "text-success" : "text-ink-muted"} aria-hidden />
                    <span>
                      <span className="font-medium">{t(`stock.reason.${m.reason}`)}</span>
                      <span className="text-ink-muted">
                        {" · "}
                        {[from ? locName(from) : null, to ? locName(to) : null].filter(Boolean).join(" → ")}
                        {m.note ? ` · ${m.note}` : ""}
                      </span>
                      {m.documentId ? (
                        <>
                          {" · "}
                          <Link to={`/invoices/${m.documentId}`} className="link">
                            {m.documentNumber ? t("stock.titlePage.invoice", { number: m.documentNumber }) : t("stock.titlePage.invoiceDraft")}
                          </Link>
                        </>
                      ) : null}
                    </span>
                  </span>
                  <span className="tabular text-ink-muted">
                    <span className="font-semibold text-ink">
                      {sign}
                      {nf.format(m.quantity)}
                    </span>{" "}
                    · {formatDate(m.movementDate, lang)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Card>
        <h2 className="text-heading mb-4">{t("stock.titlePage.details")}</h2>
        <TitleForm defaults={book} values={result?.values} errors={result?.errors} />
      </Card>

      <Card>
        <Form method="post" className="flex flex-wrap items-center justify-between gap-3">
          <CsrfInput />
          <p className="max-w-xl text-label text-ink-muted">{t("stock.titleForm.archiveHint")}</p>
          <button type="submit" name="intent" value={book.archivedAt ? "unarchive" : "archive"} className="btn btn-secondary">
            {book.archivedAt ? t("stock.titleForm.unarchive") : t("stock.titleForm.archive")}
          </button>
        </Form>
      </Card>
    </div>
  );
}
