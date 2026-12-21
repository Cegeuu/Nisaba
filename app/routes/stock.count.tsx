import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, redirect, useNavigation, useSubmit } from "react-router";
import { asc, isNull } from "drizzle-orm";
import type { Route } from "./+types/stock.count";
import { Card, CsrfInput, Notice, PageHeader, TextField } from "~/components/ui";
import { Cover, useLocationName } from "~/components/stock";
import { requireAuth, requireMutation } from "~/server/session.server";
import { balances, coverUrl, isUuid, listLocations, parseCopies, recordCount, today } from "~/server/stock.server";
import { db } from "~/server/db.server";
import { title } from "~/server/schema";
import { isIsoDate } from "~/lib/dates";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const q = new URL(request.url).searchParams.get("location");
  const locations = await listLocations();
  const loc = locations.find((l) => l.id === q) ?? locations.find((l) => l.kind === "home")!;
  const [titles, bal] = await Promise.all([
    db.select().from(title).where(isNull(title.archivedAt)).orderBy(asc(title.name)),
    balances(db, { locationId: loc.id }),
  ]);
  return {
    locationId: loc.id,
    locations: locations.map((l) => ({ id: l.id, kind: l.kind, name: l.name })),
    date: today(),
    titles: titles.map((x) => ({ id: x.id, name: x.name, cover: coverUrl(x.webshopSlug), expected: bal.find((b) => b.titleId === x.id)?.quantity ?? 0 })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const locationId = String(form.get("location") ?? "");
  const date = String(form.get("date") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const counts = new Map<string, number>();
  const errors: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    const m = /^count\[([0-9a-f-]{36})\]$/.exec(k);
    if (!m || typeof v !== "string" || !v.trim()) continue;
    const n = parseCopies(v);
    if (n === null) errors[m[1]!] = "invalid_copies";
    else counts.set(m[1]!, n);
  }
  if (!isIsoDate(date)) errors.date = "invalid_date";
  if (!isUuid(locationId)) errors.location = "invalid";
  if (Object.keys(errors).length) return { errors };
  const r = await db.transaction((tx) => recordCount(tx, { locationId, date, note, counts }, context.ip));
  if (!r.ok) return { errors: { _form: "invalid" } };
  return redirect(`/stock?counted=${r.corrections}`);
}

export default function Count({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const locName = useLocationName();
  const submit = useSubmit();
  const nav = useNavigation();
  const d = loaderData;
  const errors = (actionData as { errors?: Record<string, string> } | undefined)?.errors;
  const [counted, setCounted] = useState<Record<string, string>>({});
  const nf = new Intl.NumberFormat(lang === "nl" ? "nl-BE" : "en-BE", { signDisplay: "exceptZero" });

  return (
    <div className="space-y-6">
      <PageHeader title={t("stock.countPage.title")} eyebrow={t("stock.title")} />
      <p className="-mt-4 max-w-2xl text-ink-muted">{t("stock.countPage.intro")}</p>

      <Form method="get" className="max-w-sm">
        <label htmlFor="location" className="label">
          {t("stock.countPage.location")}
        </label>
        <select id="location" name="location" className="input" defaultValue={d.locationId} onChange={(e) => submit(e.currentTarget.form)}>
          {d.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {locName(l)}
            </option>
          ))}
        </select>
      </Form>

      {errors?._form ? <Notice tone="danger">{t("errors.invalid")}</Notice> : null}

      <Form method="post" className="space-y-6" noValidate key={d.locationId}>
        <CsrfInput />
        <input type="hidden" name="location" value={d.locationId} />
        <Card className="p-0 md:p-0">
          <table className="w-full">
            <thead>
              <tr className="border-b border-line text-left text-label text-ink-muted">
                <th scope="col" className="px-4 py-3 font-medium md:px-6">
                  {t("stock.move.book")}
                </th>
                <th scope="col" className="px-2 py-3 text-right font-medium">
                  {t("stock.countPage.expected")}
                </th>
                <th scope="col" className="w-28 px-2 py-3 text-right font-medium">
                  {t("stock.countPage.counted")}
                </th>
                <th scope="col" className="hidden px-4 py-3 text-right font-medium sm:table-cell md:px-6">
                  {t("stock.countPage.difference")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.titles.map((b) => {
                const raw = counted[b.id];
                const diff = raw && /^\d+$/.test(raw) ? Number(raw) - b.expected : 0;
                const id = `count-${b.id}`;
                return (
                  <tr key={b.id}>
                    <td className="px-4 py-3 md:px-6">
                      <label htmlFor={id} className="flex items-center gap-3">
                        <Cover src={b.cover} alt="" size="sm" />
                        <span className="font-medium">{b.name}</span>
                      </label>
                      {errors?.[b.id] ? (
                        <p className="mt-1 text-caption text-danger" role="alert">
                          {t(`errors.${errors[b.id]}`)}
                        </p>
                      ) : null}
                    </td>
                    <td className="tabular px-2 py-3 text-right text-ink-muted">{b.expected}</td>
                    <td className="px-2 py-3">
                      <input
                        id={id}
                        name={`count[${b.id}]`}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        className="input tabular text-right"
                        defaultValue={String(b.expected)}
                        onChange={(e) => setCounted((c) => ({ ...c, [b.id]: e.currentTarget.value }))}
                        aria-invalid={errors?.[b.id] ? true : undefined}
                      />
                    </td>
                    <td className={`tabular hidden px-4 py-3 text-right sm:table-cell md:px-6 ${diff < 0 ? "text-danger" : diff > 0 ? "text-success" : "text-ink-muted"}`}>
                      {diff === 0 ? "–" : nf.format(diff)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <div className="grid gap-5 md:grid-cols-2">
          <TextField label={t("stock.move.date")} name="date" type="date" defaultValue={d.date} max={d.date} error={errors?.date} />
          <TextField label={t("stock.move.note")} name="note" maxLength={500} placeholder={t("stock.countPage.notePlaceholder")} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={nav.state !== "idle"}>
          {t("stock.countPage.submit")}
        </button>
      </Form>
    </div>
  );
}
