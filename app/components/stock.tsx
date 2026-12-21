import { useTranslation } from "react-i18next";
import { BookOpen } from "lucide-react";
import { Form } from "react-router";
import { CsrfInput, TextField } from "./ui";
import { centsToInput } from "~/lib/format";
import { formatIsbn13 } from "~/lib/identifiers";

export function Cover({ src, alt, size = "md" }: { src: string | null; alt: string; size?: "sm" | "md" | "lg" }) {
  const box = { sm: "h-12 w-8", md: "h-28 w-[4.75rem]", lg: "h-44 w-[7.5rem]" }[size];
  return src ? (
    <img src={src} alt={alt} className={`${box} shrink-0 rounded-sm object-cover shadow-sm`} loading="lazy" />
  ) : (
    <div className={`${box} flex shrink-0 items-center justify-center rounded-sm bg-surface-sunken text-ink-muted`} aria-hidden>
      <BookOpen size={size === "sm" ? 14 : 24} strokeWidth={1.5} />
    </div>
  );
}

/** "Thuis" for the home location, its own name otherwise. */
export function useLocationName() {
  const { t } = useTranslation();
  return (l: { kind: string; name: string }) => (l.kind === "home" ? t("stock.home") : l.name);
}

export type TitleDefaults = {
  name?: string;
  isbn?: string | null;
  format?: string | null;
  webshopSlug?: string | null;
  retailPriceCents?: number;
  costPriceCents?: number | null;
  lowStockThreshold?: number | null;
};

export function TitleForm({
  defaults,
  values,
  errors,
  withOpening,
}: {
  defaults?: TitleDefaults;
  values?: Record<string, string>;
  errors?: Record<string, string>;
  withOpening?: boolean;
}) {
  const { t } = useTranslation();
  const v = (key: string, fallback: string | null | undefined) => values?.[key] ?? fallback ?? "";
  return (
    <Form method="post" className="space-y-5" noValidate>
      <CsrfInput />
      <TextField label={t("stock.titleForm.name")} name="name" required maxLength={200} defaultValue={v("name", defaults?.name)} error={errors?.name} />
      <div className="grid gap-5 md:grid-cols-2">
        <TextField
          label={t("stock.titleForm.retailPrice")}
          name="retailPrice"
          inputMode="decimal"
          required
          defaultValue={v("retailPrice", defaults?.retailPriceCents !== undefined ? centsToInput(defaults.retailPriceCents) : "")}
          hint={t("stock.titleForm.retailPriceHint")}
          error={errors?.retailPrice}
        />
        <TextField
          label={t("stock.titleForm.costPrice")}
          name="costPrice"
          inputMode="decimal"
          defaultValue={v("costPrice", defaults?.costPriceCents != null ? centsToInput(defaults.costPriceCents) : "")}
          hint={t("stock.titleForm.costPriceHint")}
          error={errors?.costPrice}
        />
        <TextField label={t("stock.titleForm.isbn")} name="isbn" inputMode="numeric" defaultValue={v("isbn", defaults?.isbn ? formatIsbn13(defaults.isbn) : "")} error={errors?.isbn} />
        <TextField label={t("stock.titleForm.format")} name="format" maxLength={100} placeholder={t("stock.titleForm.formatPlaceholder")} defaultValue={v("format", defaults?.format)} error={errors?.format} />
        <TextField
          label={t("stock.titleForm.lowStock")}
          name="lowStockThreshold"
          inputMode="numeric"
          defaultValue={v("lowStockThreshold", defaults?.lowStockThreshold != null ? String(defaults.lowStockThreshold) : "")}
          hint={t("stock.titleForm.lowStockHint")}
          error={errors?.lowStockThreshold}
        />
        <TextField
          label={t("stock.titleForm.webshopSlug")}
          name="webshopSlug"
          maxLength={80}
          autoCapitalize="none"
          defaultValue={v("webshopSlug", defaults?.webshopSlug)}
          hint={t("stock.titleForm.webshopSlugHint")}
          error={errors?.webshopSlug}
        />
      </div>
      {withOpening ? (
        <TextField
          label={t("stock.titleForm.opening")}
          name="opening"
          inputMode="numeric"
          className="md:max-w-xs"
          defaultValue={v("opening", "")}
          hint={t("stock.titleForm.openingHint")}
          error={errors?.opening}
        />
      ) : null}
      <button type="submit" name="intent" value="save" className="btn btn-primary">
        {t("stock.titleForm.save")}
      </button>
    </Form>
  );
}
