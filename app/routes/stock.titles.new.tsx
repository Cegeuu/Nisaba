import { useTranslation } from "react-i18next";
import { redirect } from "react-router";
import type { Route } from "./+types/stock.titles.new";
import { Card, PageHeader } from "~/components/ui";
import { TitleForm } from "~/components/stock";
import { requireAuth, requireMutation } from "~/server/session.server";
import { createTitle, homeLocation, parseCopies, recordMovements, slugTaken, titleSchema, today } from "~/server/stock.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  return null;
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form } = await requireMutation(request);
  const values = formObject(form);
  const parsed = titleSchema.safeParse(values);
  const opening = parseCopies(values.opening);
  const errors = parsed.success ? {} : fieldErrors(parsed.error);
  if (opening === null) errors.opening = "invalid_copies";
  if (parsed.success && parsed.data.webshopSlug && (await slugTaken(parsed.data.webshopSlug))) errors.webshopSlug = "slug_taken";
  if (!parsed.success || Object.keys(errors).length) return { errors, values };
  const id = await db.transaction(async (tx) => {
    const id = await createTitle(tx, parsed.data);
    await audit(tx, { action: "title.created", entity: "title", entityId: id, ip: context.ip });
    if (opening) {
      const home = await homeLocation(tx);
      const r = await recordMovements(tx, { reason: "opening", date: today(), fromId: null, toId: home.id, note: null, items: [{ titleId: id, quantity: opening }] }, context.ip);
      if (!r.ok) throw new Error("opening stock failed");
    }
    return id;
  });
  return redirect(`/stock/titles/${id}`);
}

export default function NewTitle({ actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t("stock.newTitle")} eyebrow={t("stock.title")} />
      <Card>
        <TitleForm withOpening values={actionData?.values} errors={actionData?.errors} />
      </Card>
    </div>
  );
}
