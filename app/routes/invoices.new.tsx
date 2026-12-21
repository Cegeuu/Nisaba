import { useTranslation } from "react-i18next";
import { Form, Link, redirect } from "react-router";
import { Plus } from "lucide-react";
import type { Route } from "./+types/invoices.new";
import { Card, CsrfInput, Notice, PageHeader, SelectField } from "~/components/ui";
import { requireAuth, requireMutation } from "~/server/session.server";
import { listClients } from "~/server/clients.server";
import { getBusiness } from "~/server/business.server";
import { createDraft } from "~/server/invoices.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const [clients, business] = await Promise.all([listClients(), getBusiness()]);
  return {
    clients: clients.map((c) => ({ id: c.id, name: c.name })),
    hasBusiness: !!business,
    preselect: new URL(request.url).searchParams.get("client"),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const clientId = String(form.get("clientId") ?? "");
  const id = await db.transaction(async (tx) => {
    const id = await createDraft(tx, clientId);
    if (id) await audit(tx, { action: "invoice.draft_created", entity: "document", entityId: id, ip: context.ip });
    return id;
  });
  if (!id) return { error: "client_required" };
  return redirect(`/invoices/${id}`);
}

export default function NewInvoice({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <PageHeader title={t("invoices.new")} eyebrow={t("invoices.title")} />
      {!loaderData.hasBusiness ? (
        <div className="mb-6">
          <Notice tone="warning">
            {t("invoices.needBusiness")}{" "}
            <Link to="/settings" className="link">{t("invoices.needBusinessLink")}</Link>
          </Notice>
        </div>
      ) : null}
      <Card>
        <h2 className="text-title font-semibold">{t("invoices.whoQuestion")}</h2>
        {loaderData.clients.length ? (
          <Form method="post" className="mt-4 space-y-4">
            <CsrfInput />
            <SelectField label={t("invoices.client")} name="clientId" defaultValue={loaderData.preselect ?? ""} error={actionData?.error}>
              <option value="" disabled>
                {t("invoices.pickClient")}
              </option>
              {loaderData.clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </SelectField>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className="btn btn-primary">{t("invoices.start")}</button>
              <Link to="/clients/new?next=/invoices/new" className="btn btn-ghost">
                <Plus size={18} aria-hidden /> {t("clients.new")}
              </Link>
            </div>
          </Form>
        ) : (
          <div className="mt-4">
            <p className="text-ink-muted">{t("invoices.noClientsYet")}</p>
            <Link to="/clients/new?next=/invoices/new" className="btn btn-primary mt-4">
              <Plus size={18} aria-hidden /> {t("clients.new")}
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
}
