import { useTranslation } from "react-i18next";
import { Form, redirect } from "react-router";
import type { Route } from "./+types/stock.locations.new";
import { Card, CsrfInput, Notice, PageHeader, TextField } from "~/components/ui";
import { StoreForm } from "~/components/LocationForm";
import { requireAuth, requireMutation } from "~/server/session.server";
import { createLocation, otherLocationSchema, storeSchema } from "~/server/stock.server";
import { listClients } from "~/server/clients.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  const q = new URL(request.url).searchParams;
  const kind = q.get("kind") === "other" ? ("other" as const) : ("store" as const);
  const clients = (await listClients()).filter((c) => c.kind === "company").map((c) => ({ id: c.id, name: c.name }));
  const preselect = q.get("client");
  return { kind, clients, preselect: clients.some((c) => c.id === preselect) ? preselect : null };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const values = formObject(form);
  const kind = values.kind === "other" ? "other" : "store";
  let id: string | null;
  if (kind === "store") {
    const parsed = storeSchema.safeParse(values);
    if (!parsed.success) return { errors: fieldErrors(parsed.error), values };
    id = await db.transaction(async (tx) => {
      const id = await createLocation(tx, { kind, name: parsed.data.name, clientId: parsed.data.clientId, commissionBp: parsed.data.commission });
      if (id) await audit(tx, { action: "location.created", entity: "location", entityId: id, ip: context.ip, summary: { kind } });
      return id;
    });
    if (!id) return { errors: { clientId: "client_required" }, values };
  } else {
    const parsed = otherLocationSchema.safeParse(values);
    if (!parsed.success) return { errors: fieldErrors(parsed.error), values };
    id = await db.transaction(async (tx) => {
      const id = await createLocation(tx, { kind, name: parsed.data.name });
      await audit(tx, { action: "location.created", entity: "location", entityId: id!, ip: context.ip, summary: { kind } });
      return id;
    });
  }
  return redirect(`/stock/locations/${id}`);
}

export default function NewLocation({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const { kind, clients, preselect } = loaderData;
  const result = actionData as { errors?: Record<string, string>; values?: Record<string, string> } | undefined;
  return (
    <div>
      <PageHeader title={kind === "store" ? t("stock.locationForm.storeTitle") : t("stock.locationForm.otherTitle")} eyebrow={t("stock.title")} />
      <p className="-mt-4 mb-6 max-w-2xl text-ink-muted">{kind === "store" ? t("stock.locationForm.storeIntro") : t("stock.locationForm.otherIntro")}</p>
      <Card>
        {kind === "store" ? (
          <>
            {clients.length === 0 ? (
              <div className="mb-5">
                <Notice tone="info">{t("stock.locationForm.noCompanyClients")}</Notice>
              </div>
            ) : null}
            <StoreForm
              clients={clients}
              defaults={{ clientId: result?.values?.clientId ?? preselect, name: result?.values?.name, commission: result?.values?.commission }}
              errors={result?.errors}
              submitLabel={t("stock.locationForm.save")}
              newClientNext="/stock/locations/new?kind=store"
            />
          </>
        ) : (
          <Form method="post" className="space-y-5" noValidate>
            <CsrfInput />
            <input type="hidden" name="kind" value="other" />
            <TextField label={t("stock.locationForm.otherName")} name="name" required maxLength={200} defaultValue={result?.values?.name ?? ""} error={result?.errors?.name} />
            <button type="submit" className="btn btn-primary">
              {t("stock.locationForm.save")}
            </button>
          </Form>
        )}
      </Card>
    </div>
  );
}
