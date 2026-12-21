import { useTranslation } from "react-i18next";
import { redirect } from "react-router";
import type { Route } from "./+types/clients.new";
import { Card, PageHeader } from "~/components/ui";
import { ClientForm } from "~/components/ClientForm";
import { requireAuth, requireMutation } from "~/server/session.server";
import { clientSchema, createClient } from "~/server/clients.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { refreshClientChecks } from "~/server/client-checks.server";
import { safeRedirect } from "~/lib/safe-redirect";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  return null;
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const parsed = clientSchema.safeParse(formObject(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values: formObject(form) };
  const id = await db.transaction(async (tx) => {
    const id = await createClient(tx, parsed.data);
    await audit(tx, { action: "client.created", entity: "client", entityId: id, ip: context.ip });
    return id;
  });
  await refreshClientChecks(id);
  const next = new URL(request.url).searchParams.get("next");
  return redirect(next ? safeRedirect(`${next}${next.includes("?") ? "&" : "?"}client=${id}`) : `/clients/${id}`);
}

export default function NewClient({ actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t("clients.new")} eyebrow={t("clients.title")} />
      <Card>
        <ClientForm defaults={actionData?.values as never} errors={actionData?.errors} submitLabel={t("clients.save")} />
      </Card>
    </div>
  );
}
