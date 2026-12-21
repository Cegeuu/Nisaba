import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { ClipboardList, Plus, ShoppingBag, Store, Warehouse } from "lucide-react";
import type { Route } from "./+types/stock";
import { Badge, Card, EmptyState, Notice, PageHeader } from "~/components/ui";
import { Cover, useLocationName } from "~/components/stock";
import { requireAuth } from "~/server/session.server";
import { listLocations, listStores, stockOverview } from "~/server/stock.server";
import { bpToPercentString } from "~/lib/stock";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const [{ titles }, stores, locations] = await Promise.all([stockOverview(), listStores(), listLocations()]);
  return { titles, stores, others: locations.filter((l) => l.kind !== "store") };
}

const DONE = ["opening", "received", "moved", "returned", "sold", "gift", "damaged"];

export default function Stock({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const locName = useLocationName();
  const [params] = useSearchParams();
  const { titles, stores, others } = loaderData;
  const active = titles.filter((x) => !x.archivedAt);
  const archived = titles.filter((x) => x.archivedAt);
  const done = params.get("done");
  const counted = params.get("counted");
  const nf = new Intl.NumberFormat(lang === "nl" ? "nl-BE" : "en-BE");

  const primary = active.length ? (
    <Link to="/stock/move?reason=received" className="btn btn-primary">
      <Plus size={18} aria-hidden /> {t("stock.addStock")}
    </Link>
  ) : (
    <Link to="/stock/titles/new" className="btn btn-primary">
      <Plus size={18} aria-hidden /> {t("stock.newTitle")}
    </Link>
  );

  return (
    <div className="space-y-8">
      <PageHeader title={t("stock.title")} action={primary} />

      {done && DONE.includes(done) ? <Notice tone="success">{t(`stock.done.${done}`)}</Notice> : null}
      {counted !== null && /^\d+$/.test(counted) ? (
        <Notice tone="success">{Number(counted) === 0 ? t("stock.done.count_zero") : t("stock.done.count", { count: Number(counted) })}</Notice>
      ) : null}

      {titles.length === 0 ? (
        <EmptyState title={t("stock.emptyTitle")} body={t("stock.emptyBody")} action={primary} />
      ) : (
        <>
          <nav className="flex flex-wrap gap-2" aria-label={t("stock.more")}>
            <Link to="/stock/move?reason=sold" className="btn btn-secondary">
              <ShoppingBag size={18} aria-hidden /> {t("stock.logSale")}
            </Link>
            <Link to="/stock/count" className="btn btn-secondary">
              <ClipboardList size={18} aria-hidden /> {t("stock.count")}
            </Link>
            <Link to="/stock/titles/new" className="btn btn-ghost">
              <Plus size={18} aria-hidden /> {t("stock.newTitle")}
            </Link>
          </nav>

          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {active.map((b) => (
              <li key={b.id}>
                <Link to={`/stock/titles/${b.id}`} className="card flex h-full gap-4 p-4 hover:border-lapis">
                  <Cover src={b.cover} alt="" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-display text-[20px] leading-tight">{b.name}</h2>
                      {b.low ? <Badge tone="danger">{t("stock.low")}</Badge> : null}
                    </div>
                    <p className="tabular mt-2 text-figure font-semibold tracking-tight">{nf.format(b.total)}</p>
                    <p className="text-label text-ink-muted">{t("stock.inStock")}</p>
                    {b.perLocation.length || b.sold ? (
                      <ul className="mt-3 space-y-0.5 text-label text-ink-muted">
                        {b.perLocation.map((p) => (
                          <li key={p.locationId} className="flex justify-between gap-3">
                            <span className="truncate">{locName(p)}</span>
                            <span className="tabular">{nf.format(p.quantity)}</span>
                          </li>
                        ))}
                        <li className="flex justify-between gap-3 border-t border-line pt-0.5">
                          <span>{t("stock.sold")}</span>
                          <span className="tabular">{nf.format(b.sold)}</span>
                        </li>
                      </ul>
                    ) : (
                      <p className="mt-2 text-label text-ink-muted">{t("stock.nothingAnywhere")}</p>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-heading">{t("stock.stores")}</h2>
                <p className="mt-1 max-w-xl text-ink-muted">{t("stock.storesIntro")}</p>
              </div>
              <Link to="/stock/locations/new?kind=store" className="btn btn-secondary">
                <Store size={18} aria-hidden /> {t("stock.newStore")}
              </Link>
            </div>
            {stores.length === 0 ? (
              <Card>
                <p className="text-ink-muted">{t("stock.noStores")}</p>
              </Card>
            ) : (
              <ul className="card divide-y divide-line">
                {stores.map((s) => (
                  <li key={s.id}>
                    <Link to={`/stock/locations/${s.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface">
                      <span>
                        <span className="font-semibold">{s.name}</span>
                        <span className="text-ink-muted"> · {t("stock.commission")} {bpToPercentString(s.commissionBp ?? 0, lang)}%</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="tabular text-ink-muted">
                          {t("stock.copies", { count: s.held })} {t("stock.held")}
                        </span>
                        {s.toInvoice > 0 ? <Badge tone="gold">{t("stock.toInvoiceShort", { count: s.toInvoice })}</Badge> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <h2 className="text-heading">{t("stock.otherPlaces")}</h2>
              <Link to="/stock/locations/new?kind=other" className="btn btn-ghost">
                <Warehouse size={18} aria-hidden /> {t("stock.newOther")}
              </Link>
            </div>
            <ul className="card divide-y divide-line">
              {others.map((o) => (
                <li key={o.id}>
                  <Link to={`/stock/locations/${o.id}`} className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-surface">
                    <span className="font-semibold">{locName(o)}</span>
                    <span className="tabular text-ink-muted">
                      {t("stock.copies", { count: active.reduce((a, b) => a + (b.perLocation.find((p) => p.locationId === o.id)?.quantity ?? 0), 0) })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {archived.length ? (
            <section>
              <h2 className="text-heading mb-4">{t("stock.archived")}</h2>
              <ul className="card divide-y divide-line">
                {archived.map((b) => (
                  <li key={b.id}>
                    <Link to={`/stock/titles/${b.id}`} className="flex items-center justify-between px-4 py-3 text-ink-muted hover:bg-surface">
                      {b.name}
                      <span className="tabular">{t("stock.sold")} {nf.format(b.sold)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
