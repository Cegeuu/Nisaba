import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, useNavigation } from "react-router";
import { CsrfInput, SelectField, TextAreaField, TextField } from "./ui";
import { COUNTRIES } from "~/lib/countries";

export type ClientFormValues = {
  kind: "company" | "person";
  name: string;
  contactName: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  vatNumber: string | null;
  peppolId: string | null;
  email: string | null;
  phone: string | null;
  language: "nl" | "en";
  paymentTermsDays: number | null;
  notes: string | null;
};

export function ClientForm({
  defaults,
  errors,
  submitLabel,
  intent,
}: {
  defaults?: Partial<ClientFormValues>;
  errors?: Record<string, string>;
  submitLabel: string;
  intent?: string;
}) {
  const { t, i18n } = useTranslation();
  const nav = useNavigation();
  const [kind, setKind] = useState<"company" | "person">(defaults?.kind ?? "company");
  const e = errors ?? {};

  return (
    <Form method="post" className="space-y-6" noValidate>
      <CsrfInput />
      {intent ? <input type="hidden" name="intent" value={intent} /> : null}
      <fieldset>
        <legend className="label">{t("clients.kindQuestion")}</legend>
        <div className="mt-1 inline-flex rounded-full bg-surface-sunken p-1">
          {(["company", "person"] as const).map((k) => (
            <label key={k} className={`cursor-pointer rounded-full px-4 py-2 text-label ${kind === k ? "bg-surface-raised shadow-card font-medium" : "text-ink-muted"}`}>
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
              {t(`clients.kind.${k}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <TextField label={kind === "company" ? t("clients.companyName") : t("clients.personName")} name="name" defaultValue={defaults?.name ?? ""} error={e.name} required maxLength={200} />
        {kind === "company" ? (
          <TextField label={t("clients.contactName")} name="contactName" defaultValue={defaults?.contactName ?? ""} error={e.contactName} maxLength={120} />
        ) : null}
        <TextField label={t("clients.street")} name="street" defaultValue={defaults?.street ?? ""} error={e.street} required className="md:col-span-2" maxLength={200} autoComplete="street-address" />
        <TextField label={t("clients.postalCode")} name="postalCode" defaultValue={defaults?.postalCode ?? ""} error={e.postalCode} required maxLength={20} />
        <TextField label={t("clients.city")} name="city" defaultValue={defaults?.city ?? ""} error={e.city} required maxLength={100} />
        <SelectField label={t("clients.country")} name="country" defaultValue={defaults?.country ?? "BE"} error={e.country}>
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {new Intl.DisplayNames([i18n.language === "en" ? "en" : "nl"], { type: "region" }).of(c)}
            </option>
          ))}
        </SelectField>
        {kind === "company" ? (
          <>
            <TextField label={t("clients.vatNumber")} name="vatNumber" defaultValue={defaults?.vatNumber ?? ""} error={e.vatNumber} hint={t("clients.vatHint")} maxLength={20} />
            <TextField label={t("clients.peppolId")} name="peppolId" defaultValue={defaults?.peppolId ?? ""} error={e.peppolId} hint={t("clients.peppolHint")} maxLength={60} />
          </>
        ) : null}
        <TextField label={t("clients.email")} name="email" type="email" defaultValue={defaults?.email ?? ""} error={e.email} hint={t("clients.emailHint")} maxLength={254} />
        <TextField label={t("clients.phone")} name="phone" type="tel" defaultValue={defaults?.phone ?? ""} error={e.phone} maxLength={40} />
        <SelectField label={t("clients.language")} name="language" defaultValue={defaults?.language ?? "nl"}>
          <option value="nl">Nederlands</option>
          <option value="en">English</option>
        </SelectField>
        <TextField label={t("clients.paymentTerms")} name="paymentTermsDays" type="number" min={0} max={120} defaultValue={defaults?.paymentTermsDays ?? ""} error={e.paymentTermsDays} hint={t("clients.paymentTermsHint")} />
        <TextAreaField label={t("clients.notes")} name="notes" defaultValue={defaults?.notes ?? ""} className="md:col-span-2" maxLength={2000} />
      </div>
      <button type="submit" className="btn btn-primary" disabled={nav.state !== "idle"}>
        {submitLabel}
      </button>
    </Form>
  );
}
