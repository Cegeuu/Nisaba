import { useTranslation } from "react-i18next";
import type { Route } from "./+types/money";
import { EmptyState, PageHeader } from "~/components/ui";
import { requireAuth } from "~/server/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  return null;
}

export default function Money() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t("nav.money")} />
      <EmptyState title={t("soon.moneyTitle")} body={t("soon.moneyBody")} />
    </div>
  );
}
