import { useTranslation } from "react-i18next";
import { Form, Link } from "react-router";
import { CsrfInput, SelectField, TextField } from "./ui";

export function StoreForm({
  clients,
  defaults,
  errors,
  submitLabel,
  newClientNext,
}: {
  clients: { id: string; name: string }[];
  defaults?: { clientId?: string | null; name?: string; commission?: string };
  errors?: Record<string, string>;
  submitLabel: string;
  newClientNext?: string;
}) {
  const { t } = useTranslation();
  return (
    <Form method="post" className="space-y-5" noValidate>
      <CsrfInput />
      <input type="hidden" name="kind" value="store" />
      <div>
        <SelectField label={t("stock.locationForm.client")} name="clientId" defaultValue={defaults?.clientId ?? ""} error={errors?.clientId}>
          <option value="" disabled>
            {t("stock.locationForm.pickClient")}
          </option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        {newClientNext ? (
          <Link to={`/clients/new?next=${encodeURIComponent(newClientNext)}`} className="link mt-2 inline-block text-label">
            {t("stock.locationForm.newClient")}
          </Link>
        ) : null}
      </div>
      <TextField
        label={t("stock.locationForm.name")}
        name="name"
        required
        maxLength={200}
        placeholder={t("stock.locationForm.namePlaceholder")}
        defaultValue={defaults?.name ?? ""}
        error={errors?.name}
      />
      <TextField
        label={t("stock.locationForm.commission")}
        name="commission"
        inputMode="decimal"
        className="max-w-xs"
        defaultValue={defaults?.commission ?? ""}
        hint={t("stock.locationForm.commissionHint")}
        error={errors?.commission}
      />
      <button type="submit" name="intent" value="save" className="btn btn-primary">
        {submitLabel}
      </button>
    </Form>
  );
}
