import { useTranslation } from "react-i18next";
import { Form, Link } from "react-router";
import { Plus, Search } from "lucide-react";
import type { Route } from "./+types/clients";
import { Badge, EmptyState, PageHeader } from "~/components/ui";
import { requireAuth } from "~/server/session.server";
import { listClients } from "~/server/clients.server";
import { clientType } from "~/lib/vat-rules";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const q = new URL(request.url).searchParams.get("q")?.slice(0, 100) ?? "";
  const clients = await listClients(q || undefined);
  return {
    q,
    clients: clients.map((c) => ({ id: c.id, name: c.name, city: c.city, country: c.country, type: clientType(c), peppol: c.peppolReachable })),
  };
}

export default function Clients({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const { clients, q } = loaderData;
  const newButton = (
    <Link to="/clients/new" className="btn btn-primary">
      <Plus size={18} aria-hidden /> {t("clients.new")}
    </Link>
  );
  return (
    <div>
      <PageHeader title={t("clients.title")} action={newButton} />
      {clients.length === 0 && !q ? (
        <EmptyState title={t("clients.emptyTitle")} body={t("clients.emptyBody")} action={newButton} />
      ) : (
        <>
          <Form method="get" role="search" className="mb-4 flex max-w-md gap-2">
            <label htmlFor="q" className="sr-only">
              {t("clients.search")}
            </label>
            <input id="q" name="q" defaultValue={q} className="input" placeholder={t("clients.search")} />
            <button type="submit" className="btn btn-secondary" aria-label={t("clients.search")}>
              <Search size={18} aria-hidden />
            </button>
          </Form>
          <ul className="card divide-y divide-line">
            {clients.map((c) => (
              <li key={c.id}>
                <Link to={`/clients/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface">
                  <span>
                    <span className="font-semibold">{c.name}</span>
                    <span className="text-ink-muted"> · {c.city}</span>
                  </span>
                  <span className="flex gap-2">
                    <Badge tone="neutral">{t(`clientType.${c.type}`)}</Badge>
                    {c.peppol ? <Badge tone="lapis">Peppol</Badge> : null}
                  </span>
                </Link>
              </li>
            ))}
            {clients.length === 0 ? <li className="px-4 py-6 text-ink-muted">{t("clients.noResults")}</li> : null}
          </ul>
        </>
      )}
    </div>
  );
}
