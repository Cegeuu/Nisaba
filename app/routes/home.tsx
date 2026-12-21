import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { BookOpen, Check, Circle, FilePlus, Plus } from "lucide-react";
import type { Route } from "./+types/home";
import { Card, Notice } from "~/components/ui";
import { requireAuth } from "~/server/session.server";
import { dashboard } from "~/server/dashboard.server";
import { formatDate, formatMoney } from "~/lib/format";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request);
  return { ...(await dashboard()), name: auth.user.displayName.split(" ")[0] };
}

function greetingKey() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Brussels" }).format(new Date()));
  return h < 12 ? "home.morning" : h < 18 ? "home.afternoon" : "home.evening";
}

export default function Home({ loaderData: d }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const setupDone = d.setup.business && d.setup.book && d.setup.client && d.setup.invoice;
  const calm = d.attention.length === 0 && d.lowStock.length === 0 && d.toInvoice.length === 0;
  const pct = Math.min(100, Math.round(d.exemptionUsed * 100));

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-display-l" suppressHydrationWarning>
          {t(greetingKey(), { name: d.name })}
        </h1>
        <Link to="/invoices/new" className="btn btn-primary">
          <Plus size={18} aria-hidden /> {t("invoices.new")}
        </Link>
      </header>

      {!setupDone ? (
        <Card>
          <h2 className="text-heading">{t("home.setupTitle")}</h2>
          <ul className="mt-4 space-y-2">
            {[
              { done: d.setup.business, to: "/settings", label: t("home.setupBusiness") },
              { done: d.setup.book, to: "/stock/titles/new", label: t("home.setupBook") },
              { done: d.setup.client, to: "/clients/new", label: t("home.setupClient") },
              { done: d.setup.invoice, to: "/invoices/new", label: t("home.setupInvoice") },
            ].map((s) => (
              <li key={s.to} className="flex items-center gap-3">
                {s.done ? <Check size={20} className="text-success" aria-hidden /> : <Circle size={20} className="text-ink-muted" aria-hidden />}
                {s.done ? <span className="text-ink-muted line-through">{s.label}</span> : <Link to={s.to} className="link">{s.label}</Link>}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-4">
        <Card>
          <p className="eyebrow">{t("home.toReceive")}</p>
          <p className="tabular mt-2 text-figure font-semibold tracking-tight">{formatMoney(d.toReceive, lang)}</p>
          {d.overdueCount > 0 ? (
            <p className="mt-1 text-label text-danger">{t("home.overdue", { count: d.overdueCount, amount: formatMoney(d.overdueCents, lang) })}</p>
          ) : (
            <p className="mt-1 text-label text-ink-muted">{t("home.nothingOverdue")}</p>
          )}
        </Card>
        <Card>
          <p className="eyebrow">{t("home.invoicedThisYear")}</p>
          <p className="tabular mt-2 text-figure font-semibold tracking-tight">{formatMoney(d.invoicedThisYear, lang)}</p>
          {d.drafts > 0 ? <p className="mt-1 text-label text-ink-muted">{t("home.drafts", { count: d.drafts })}</p> : null}
        </Card>
        {d.hasStores ? (
          <Card>
            <p className="eyebrow">{t("home.copiesOut")}</p>
            <p className="tabular mt-2 text-figure font-semibold tracking-tight">{d.copiesInStores}</p>
            <p className="mt-1 text-label text-ink-muted">{t("home.copiesOutHint")}</p>
          </Card>
        ) : null}
        {d.exempt ? (
          <Card>
            <p className="eyebrow">{t("home.exemptionTitle")}</p>
            <p className="tabular mt-2 text-figure font-semibold tracking-tight">{pct}%</p>
            {/* SVG attributes instead of inline styles, which the CSP blocks. */}
            <svg className="mt-3 h-2 w-full overflow-hidden rounded-full" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t("home.exemptionTitle")}>
              <rect width="100%" height="100%" className="fill-surface-sunken" />
              <rect width={`${pct}%`} height="100%" className={pct >= 80 ? "fill-danger" : "fill-lapis"} />
            </svg>
            <p className="mt-2 text-caption text-ink-muted">{t("home.exemptionHint")}</p>
          </Card>
        ) : null}
      </div>

      {d.exempt && pct >= 80 ? <Notice tone="warning">{t("home.exemptionWarning")}</Notice> : null}

      <section>
        <h2 className="text-heading mb-4">{t("home.attention")}</h2>
        {calm ? (
          <p className="text-ink-muted">{t("home.allCalm")}</p>
        ) : (
          <ul className="card divide-y divide-line">
            {d.attention.map((a) => (
              <li key={a.id}>
                <Link to={`/invoices/${a.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface">
                  <span>
                    <span className="font-semibold">{a.number}</span> · {a.clientName}
                  </span>
                  <span className="tabular text-danger">
                    {formatMoney(a.outstanding, lang)} · {t("home.dueOn", { date: formatDate(a.dueDate, lang) })}
                  </span>
                </Link>
              </li>
            ))}
            {d.toInvoice.map((s) => (
              <li key={s.id}>
                <Link to={`/stock/locations/${s.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                  <FilePlus size={18} className="text-gold" aria-hidden />
                  {t("home.toInvoice", { store: s.name, count: s.copies })}
                </Link>
              </li>
            ))}
            {d.lowStock.map((b) => (
              <li key={b.id}>
                <Link to={`/stock/titles/${b.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                  <BookOpen size={18} className="text-danger" aria-hidden />
                  {t("home.lowStock", { name: b.name, count: b.atHome })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
