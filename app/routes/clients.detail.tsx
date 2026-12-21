import { useTranslation } from "react-i18next";
import { Form, Link, redirect } from "react-router";
import { FilePlus, RefreshCw } from "lucide-react";
import type { Route } from "./+types/clients.detail";
import { Badge, Card, CsrfInput, Notice, PageHeader } from "~/components/ui";
import { ClientForm } from "~/components/ClientForm";
import { requireAuth, requireMutation } from "~/server/session.server";
import { archiveClient, clientSchema, getClient, updateClient } from "~/server/clients.server";
import { refreshClientChecks } from "~/server/client-checks.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { clientType, preferredChannel } from "~/lib/vat-rules";
import { formatDateTime } from "~/lib/format";
import { useRootData } from "~/root";

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAuth(request);
  const c = await getClient(params.id);
  if (!c) throw new Response("Not found", { status: 404 });
  return { client: c, type: clientType(c), channel: preferredChannel(c) };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const current = await getClient(params.id);
  if (!current) throw new Response("Not found", { status: 404 });
  const intent = form.get("intent");

  if (intent === "check") {
    await refreshClientChecks(current.id);
    return { checked: true };
  }
  if (intent === "archive") {
    await db.transaction(async (tx) => {
      await archiveClient(tx, current.id);
      await audit(tx, { action: "client.archived", entity: "client", entityId: current.id, ip: context.ip });
    });
    return redirect("/clients");
  }
  const parsed = clientSchema.safeParse(formObject(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  await db.transaction(async (tx) => {
    await updateClient(tx, current.id, parsed.data, current);
    await audit(tx, { action: "client.updated", entity: "client", entityId: current.id, ip: context.ip });
  });
  if (parsed.data.vatNumber !== current.vatNumber || parsed.data.peppolId !== current.peppolId) {
    await refreshClientChecks(current.id);
  }
  return { saved: true };
}

export default function ClientDetail({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const { client: c, type, channel } = loaderData;
  const result = actionData as { saved?: boolean; errors?: Record<string, string> } | undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        eyebrow={t("clients.title")}
        action={
          <Link to={`/invoices/new?client=${c.id}`} className="btn btn-primary">
            <FilePlus size={18} aria-hidden /> {t("clients.newInvoice")}
          </Link>
        }
      />
      {c.archivedAt ? <Notice tone="warning">{t("clients.archivedNotice")}</Notice> : null}
      {result?.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}

      <Card>
        <h2 className="text-title font-semibold">{t("clients.howInvoiced")}</h2>
        <p className="mt-1 text-ink-muted">{t(`clients.channelExplain.${type}`)}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge tone="neutral">{t(`clientType.${type}`)}</Badge>
          <Badge tone="lapis">{channel === "peppol" ? t("channel.peppol") : t("channel.email")}</Badge>
          {c.vatNumber ? (
            c.vatCheckValid === true ? (
              <Badge tone="success">{t("clients.vatValid")}</Badge>
            ) : c.vatCheckValid === false ? (
              <Badge tone="danger">{t("clients.vatInvalid")}</Badge>
            ) : (
              <Badge tone="gold">{t("clients.vatUnchecked")}</Badge>
            )
          ) : null}
          {c.peppolId ? (
            c.peppolReachable === true ? (
              <Badge tone="success">{t("clients.peppolFound")}</Badge>
            ) : c.peppolReachable === false ? (
              <Badge tone="danger">{t("clients.peppolNotFound")}</Badge>
            ) : (
              <Badge tone="gold">{t("clients.peppolUnchecked")}</Badge>
            )
          ) : null}
        </div>
        {c.vatCheckName ? <p className="mt-3 text-label text-ink-muted">{t("clients.viesName", { name: c.vatCheckName })}</p> : null}
        {c.vatCheckedAt ? <p className="text-caption text-ink-muted">{t("clients.checkedAt", { date: formatDateTime(c.vatCheckedAt, lang) })}</p> : null}
        {channel === "peppol" && c.peppolReachable === false ? (
          <div className="mt-4">
            <Notice tone="warning">{t("clients.peppolMissingWarning")}</Notice>
          </div>
        ) : null}
        {c.vatNumber || c.peppolId ? (
          <Form method="post" className="mt-4">
            <CsrfInput />
            <input type="hidden" name="intent" value="check" />
            <button type="submit" className="btn btn-secondary">
              <RefreshCw size={16} aria-hidden /> {t("clients.checkAgain")}
            </button>
          </Form>
        ) : null}
      </Card>

      <Card>
        <ClientForm defaults={c} errors={result?.errors} submitLabel={t("clients.save")} />
      </Card>

      {!c.archivedAt ? (
        <Form method="post">
          <CsrfInput />
          <input type="hidden" name="intent" value="archive" />
          <button type="submit" className="btn btn-danger">
            {t("clients.archive")}
          </button>
          <p className="mt-2 text-caption text-ink-muted">{t("clients.archiveHint")}</p>
        </Form>
      ) : null}
    </div>
  );
}
