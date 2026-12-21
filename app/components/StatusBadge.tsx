import { useTranslation } from "react-i18next";
import { Badge } from "./ui";

const TONE = {
  draft: "neutral",
  open: "lapis",
  overdue: "danger",
  partly_paid: "gold",
  paid: "success",
  credited: "neutral",
} as const;

export function StatusBadge({ status }: { status: keyof typeof TONE }) {
  const { t } = useTranslation();
  return <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>;
}
