import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/stock.move";
import { Card, CsrfInput, Notice, PageHeader, SelectField, TextField } from "~/components/ui";
import { Cover, useLocationName } from "~/components/stock";
import { requireAuth, requireMutation } from "~/server/session.server";
import { MOVEMENT_REASONS, balances, coverUrl, isUuid, listLocations, movementShape, parseCopies, recordMovements, sellOutright, today } from "~/server/stock.server";
import { bpToPercentString, storeUnitPrice } from "~/lib/stock";
import { db } from "~/server/db.server";
import { title } from "~/server/schema";
import { isNull, asc } from "drizzle-orm";
import { isIsoDate } from "~/lib/dates";
import { formatMoney } from "~/lib/format";
import type { MovementReason } from "~/server/schema";
import { useRootData } from "~/root";

type Reason = Exclude<MovementReason, "count_correction">;
type Mode = Reason | "storeSold" | "outright";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

function readReason(v: string | null): Reason {
  return MOVEMENT_REASONS.includes(v as Reason) ? (v as Reason) : "received";
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const q = new URL(request.url).searchParams;
  const reason = readReason(q.get("reason"));
  const [titles, locations, bal] = await Promise.all([
    db.select().from(title).where(isNull(title.archivedAt)).orderBy(asc(title.name)),
    listLocations(),
    balances(),
  ]);
  const home = locations.find((l) => l.kind === "home")!;
  const stores = locations.filter((l) => l.kind === "store");
  const qFrom = q.get("from");
  const qTo = q.get("to");
  const outrightId = q.get("outright");
  const outrightStore = reason === "sold" && isUuid(outrightId) ? stores.find((s) => s.id === outrightId) ?? null : null;
  const fromStore = reason === "sold" && isUuid(qFrom) ? stores.find((s) => s.id === qFrom) ?? null : null;
  const mode: Mode = outrightStore ? "outright" : fromStore ? "storeSold" : reason;
  const shape = movementShape(reason);
  const known = (id: string | null) => (isUuid(id) && locations.some((l) => l.id === id) ? id : null);

  let from: string | null = null;
  let to: string | null = null;
  if (shape.from) from = known(qFrom) ?? (reason === "returned" ? stores[0]?.id ?? null : home.id);
  if (shape.to) to = known(qTo) ?? (reason === "moved" ? stores[0]?.id ?? null : home.id);
  if (outrightStore) from = home.id;

  return {
    reason,
    mode,
    shape,
    from,
    to,
    outrightStore: outrightStore ? { id: outrightStore.id, name: outrightStore.name, commissionBp: outrightStore.commissionBp ?? 0 } : null,
    focusTitle: q.get("title"),
    date: today(),
    titles: titles.map((x) => ({ id: x.id, name: x.name, cover: coverUrl(x.webshopSlug), retail: x.retailPriceCents })),
    locations: locations.map((l) => ({ id: l.id, kind: l.kind, name: l.name, commissionBp: l.commissionBp })),
    balances: bal,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const reason = readReason(String(form.get("reason") ?? ""));
  const date = String(form.get("date") ?? "");
  const from = String(form.get("from") ?? "") || null;
  const to = String(form.get("to") ?? "") || null;
  const outright = String(form.get("outright") ?? "") || null;
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const items: { titleId: string; quantity: number }[] = [];
  const errors: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    const m = /^qty\[([0-9a-f-]{36})\]$/.exec(k);
    if (!m || typeof v !== "string") continue;
    const n = parseCopies(v);
    if (n === null) errors[m[1]!] = "invalid_copies";
    else if (n > 0) items.push({ titleId: m[1]!, quantity: n });
  }
  if (!isIsoDate(date)) errors.date = "invalid_date";
  if (Object.keys(errors).length) return { errors };
  if (!items.length) return { problem: "noItems" as const };

  if (reason === "sold" && isUuid(outright)) {
    const r = await db.transaction((tx) => sellOutright(tx, outright, date, items, context.ip));
    if (!r.ok) return r.problem.code === "not_enough" ? { notEnough: { [r.problem.titleId]: r.problem.available } } : { problem: "badLocation" as const };
    return redirect(`/invoices/${r.documentId}`);
  }
  const r = await db.transaction((tx) => recordMovements(tx, { reason, date, fromId: from, toId: to, note, items }, context.ip));
  if (!r.ok) {
    if (r.problem.code === "not_enough") return { notEnough: { [r.problem.titleId]: r.problem.available } };
    return { problem: r.problem.code === "no_items" ? ("noItems" as const) : ("badLocation" as const) };
  }
  const locs = await listLocations();
  const store = (id: string | null) => locs.find((l) => l.id === id && l.kind === "store");
  if (reason === "sold" && store(from)) return redirect(`/stock/locations/${from}?sold=1`);
  if ((reason === "moved" || reason === "opening") && store(to)) return redirect(`/stock/locations/${to}?done=${reason}`);
  if (reason === "returned" && store(from)) return redirect(`/stock/locations/${from}?done=returned`);
  return redirect(`/stock?done=${reason}`);
}

export default function Move({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const locName = useLocationName();
  const nav = useNavigation();
  const d = loaderData;
  const result = actionData as
    | { errors?: Record<string, string>; problem?: "noItems" | "badLocation"; notEnough?: Record<string, number> }
    | undefined;
  const [from, setFrom] = useState(d.from ?? "");
  const [to, setTo] = useState(d.to ?? "");
  const nf = new Intl.NumberFormat(lang === "nl" ? "nl-BE" : "en-BE");
  const available = (titleId: string) => d.balances.find((b) => b.titleId === titleId && b.locationId === from)?.quantity ?? 0;
  const fixedFrom = d.mode === "storeSold" || d.mode === "outright";
  const locOptions = (filter: (l: (typeof d.locations)[number]) => boolean) =>
    d.locations.filter(filter).map((l) => (
      <option key={l.id} value={l.id}>
        {locName(l)}
      </option>
    ));
  const fromStoreName = d.locations.find((l) => l.id === d.from)?.name;
  const titleText = t(`stock.move.${d.mode}.title`);
  const needsStore = (d.reason === "moved" && !d.to) || (d.reason === "returned" && !d.from);

  return (
    <div>
      <PageHeader title={titleText} eyebrow={d.mode === "storeSold" ? fromStoreName : d.outrightStore?.name ?? t("stock.title")} />
      <p className="-mt-4 mb-6 max-w-2xl text-ink-muted">{t(`stock.move.${d.mode}.intro`)}</p>

      {d.titles.length === 0 ? (
        <Notice tone="info">{t("stock.move.noTitles")}</Notice>
      ) : needsStore ? (
        <Notice tone="info">{t("stock.move.noStoresYet")}</Notice>
      ) : (
        <Form method="post" className="space-y-6" noValidate>
          <CsrfInput />
          <input type="hidden" name="reason" value={d.reason} />
          {d.outrightStore ? <input type="hidden" name="outright" value={d.outrightStore.id} /> : null}
          {result?.problem ? <Notice tone="danger">{t(`stock.move.${result.problem}`)}</Notice> : null}

          <Card>
            <div className="grid gap-5 md:grid-cols-3">
              <TextField label={t("stock.move.date")} name="date" type="date" defaultValue={d.date} max={d.date} required error={result?.errors?.date} />
              {d.shape.from ? (
                fixedFrom ? (
                  <input type="hidden" name="from" value={from} />
                ) : (
                  <SelectField label={t("stock.move.from")} name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
                    {locOptions((l) => (d.reason === "returned" ? l.kind !== "home" : true))}
                  </SelectField>
                )
              ) : null}
              {d.shape.to ? (
                <SelectField label={d.reason === "moved" ? t("stock.move.store") : t("stock.move.to")} name="to" value={to} onChange={(e) => setTo(e.currentTarget.value)}>
                  {locOptions((l) => l.id !== from && (d.reason === "moved" ? l.kind !== "home" : true))}
                </SelectField>
              ) : null}
            </div>
          </Card>

          <Card className="p-0 md:p-0">
            <table className="w-full">
              <thead>
                <tr className="border-b border-line text-left text-label text-ink-muted">
                  <th scope="col" className="px-4 py-3 font-medium md:px-6">
                    {t("stock.move.book")}
                  </th>
                  {d.shape.from ? (
                    <th scope="col" className="px-2 py-3 text-right font-medium">
                      {t("stock.move.available")}
                    </th>
                  ) : null}
                  <th scope="col" className="w-28 px-4 py-3 text-right font-medium md:px-6">
                    {t("stock.move.copies")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.titles.map((b) => {
                  const err = result?.errors?.[b.id];
                  const short = result?.notEnough?.[b.id];
                  const id = `qty-${b.id}`;
                  return (
                    <tr key={b.id}>
                      <td className="px-4 py-3 md:px-6">
                        <label htmlFor={id} className="flex items-center gap-3">
                          <Cover src={b.cover} alt="" size="sm" />
                          <span>
                            <span className="font-medium">{b.name}</span>
                            {d.mode === "outright" && d.outrightStore ? (
                              <span className="block text-caption text-ink-muted">
                                {t("stock.move.storePrice", {
                                  price: formatMoney(storeUnitPrice(b.retail, d.outrightStore.commissionBp), lang),
                                  pct: bpToPercentString(d.outrightStore.commissionBp, lang),
                                })}
                              </span>
                            ) : null}
                          </span>
                        </label>
                        {err || short !== undefined ? (
                          <p className="mt-1 text-caption text-danger" role="alert">
                            {short !== undefined ? t("errors.not_enough", { available: short }) : t(`errors.${err}`)}
                          </p>
                        ) : null}
                      </td>
                      {d.shape.from ? <td className="tabular px-2 py-3 text-right text-ink-muted">{nf.format(available(b.id))}</td> : null}
                      <td className="px-4 py-3 md:px-6">
                        <input
                          id={id}
                          name={`qty[${b.id}]`}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          className="input tabular text-right"
                          autoFocus={d.focusTitle === b.id}
                          aria-invalid={err || short !== undefined ? true : undefined}
                          placeholder="0"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          <TextField label={t("stock.move.note")} name="note" maxLength={500} placeholder={t("stock.move.notePlaceholder")} className="max-w-xl" />

          <button type="submit" className="btn btn-primary" disabled={nav.state !== "idle"}>
            {t(`stock.move.${d.mode}.submit`)}
          </button>
        </Form>
      )}
    </div>
  );
}
