import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Plus } from "lucide-react";
import type { Route } from "./+types/invoices";
import { EmptyState, PageHeader } from "~/components/ui";
import { StatusBadge } from "~/components/StatusBadge";
import { requireAuth } from "~/server/session.server";
import { displayStatus, listDocuments } from "~/server/invoices.server";
import { formatDate, formatMoney } from "~/lib/format";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const docs = await listDocuments();
  return {
    docs: docs.map((d) => ({
      id: d.id,
      number: d.number,
      docType: d.docType,
      clientName: d.clientName,
      issueDate: d.issueDate,
      dueDate: d.dueDate,
      totalCents: d.totalCents,
      status: displayStatus(d, d.paidCents, d.creditedCents),
    })),
  };
}

export default function Invoices({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const newButton = (
    <Link to="/invoices/new" className="btn btn-primary">
      <Plus size={18} aria-hidden /> {t("invoices.new")}
    </Link>
  );
  return (
    <div>
      <PageHeader title={t("invoices.title")} action={newButton} />
      {loaderData.docs.length === 0 ? (
        <EmptyState title={t("invoices.emptyTitle")} body={t("invoices.emptyBody")} action={newButton} />
      ) : (
        <>
          {/* Table on laptop */}
          <div className="card hidden overflow-hidden md:block">
            <table className="w-full text-left">
              <thead className="bg-surface-sunken text-label text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("invoices.number")}</th>
                  <th className="px-4 py-3 font-medium">{t("invoices.client")}</th>
                  <th className="px-4 py-3 font-medium">{t("invoices.date")}</th>
                  <th className="px-4 py-3 font-medium">{t("invoices.due")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("invoices.amount")}</th>
                  <th className="px-4 py-3 font-medium">{t("invoices.status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loaderData.docs.map((d) => (
                  <tr key={d.id} className="hover:bg-surface">
                    <td className="px-4 py-3">
                      <Link to={`/invoices/${d.id}`} className="font-semibold text-lapis">
                        {d.number ?? t("invoices.draft")}
                      </Link>
                      {d.docType === "credit_note" ? <span className="ml-2 text-caption text-ink-muted">{t("invoices.creditNote")}</span> : null}
                    </td>
                    <td className="px-4 py-3">{d.clientName}</td>
                    <td className="px-4 py-3">{formatDate(d.issueDate, lang)}</td>
                    <td className="px-4 py-3">{formatDate(d.dueDate, lang)}</td>
                    <td className="px-4 py-3 text-right">{d.docType === "credit_note" ? "− " : ""}{formatMoney(d.totalCents, lang)}</td>
                    <td className="px-4 py-3"><StatusBadge status={d.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Cards on phone */}
          <ul className="space-y-3 md:hidden">
            {loaderData.docs.map((d) => (
              <li key={d.id}>
                <Link to={`/invoices/${d.id}`} className="card block p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{d.number ?? t("invoices.draft")}</span>
                    <StatusBadge status={d.status} />
                  </div>
                  <div className="mt-1 flex justify-between text-ink-muted">
                    <span>{d.clientName}</span>
                    <span className="tabular text-ink">{formatMoney(d.totalCents, lang)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
