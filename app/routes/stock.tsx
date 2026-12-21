import { useTranslation } from "react-i18next";
import type { Route } from "./+types/stock";
import { EmptyState, PageHeader } from "~/components/ui";
import { requireAuth } from "~/server/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  await requireAuth(request);
  return null;
}

export default function Stock() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t("nav.stock")} />
      <EmptyState title={t("soon.stockTitle")} body={t("soon.stockBody")} />
    </div>
  );
}
