import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Form, Link, useNavigation, useSearchParams } from "react-router";
import { ChevronRight, Shield, Users } from "lucide-react";
import type { Route } from "./+types/settings";
import { Card, CheckboxField, CsrfInput, Notice, PageHeader, SelectField, TextAreaField, TextField } from "~/components/ui";
import { StepUpPrompt } from "~/components/StepUp";
import { hasFreshAuth, requireAuth, requireMutation } from "~/server/session.server";
import { businessSchema, getBusiness, identityChanged, saveBusiness } from "~/server/business.server";
import { peekNextNumbers, setNextNumber } from "~/server/invoices.server";
import { fieldErrors, formObject } from "~/server/forms.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { sendSecurityAlert } from "~/server/mail.server";
import { appUser } from "~/server/schema";
import { eq } from "drizzle-orm";
import { formatIban, maskIban } from "~/lib/identifiers";
import { todayInBrussels } from "~/lib/dates";
import { z } from "zod";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request);
  const b = await getBusiness();
  const year = Number(todayInBrussels().slice(0, 4));
  return {
    business: b ? { ...b, ibanEnc: undefined, iban: formatIban(b.iban) } : null,
    numbers: await peekNextNumbers(year),
    year,
    prefs: { locale: auth.user.locale, idleTimeoutMinutes: auth.user.idleTimeoutMinutes },
    today: todayInBrussels(),
  };
}

const prefsSchema = z.object({
  locale: z.enum(["nl", "en"]),
  idleTimeoutMinutes: z.coerce.number().int().min(5).max(240),
});

export async function action({ request, context }: Route.ActionArgs) {
  const { form, session, user } = await requireMutation(request);
  const intent = form.get("intent");
  const ip = context.ip;

  if (intent === "prefs") {
    const parsed = prefsSchema.safeParse(formObject(form));
    if (!parsed.success) return { intent, errors: fieldErrors(parsed.error) };
    await db.transaction(async (tx) => {
      await tx.update(appUser).set(parsed.data).where(eq(appUser.id, user.id));
      await audit(tx, { action: "settings.preferences", ip, summary: parsed.data });
    });
    return { intent, saved: true };
  }

  if (intent === "numbering") {
    const next = Number(form.get("nextInvoice"));
    const year = Number(todayInBrussels().slice(0, 4));
    const ok = await db.transaction(async (tx) => {
      const changed = await setNextNumber(tx, "invoice", year, next);
      if (changed) await audit(tx, { action: "settings.numbering", ip, summary: { year, nextInvoice: next } });
      return changed;
    });
    return ok ? { intent, saved: true } : { intent, errors: { nextInvoice: "number_backwards" } };
  }

  // Business profile
  const values = formObject(form);
  const parsed = businessSchema.safeParse(values);
  if (!parsed.success) return { intent: "business", errors: fieldErrors(parsed.error), values };
  const current = await getBusiness();
  const changed = identityChanged(current, parsed.data);
  if (changed.length && !hasFreshAuth(session)) {
    return { intent: "business", needsReauth: true, values };
  }
  await db.transaction(async (tx) => {
    await saveBusiness(tx, parsed.data);
    await audit(tx, { action: current ? "business.updated" : "business.created", ip, summary: { identityFields: changed } });
  });
  if (changed.includes("iban")) {
    void sendSecurityAlert(
      "bankrekening gewijzigd / bank account changed",
      `Het rekeningnummer op je facturen is gewijzigd naar ${maskIban(parsed.data.iban)}.\nThe bank account on your invoices was changed to ${maskIban(parsed.data.iban)}.\n\nWas jij dit niet? Meld je meteen aan en kies "Overal afmelden".`,
    );
  }
  return { intent: "business", saved: true };
}

export default function Settings({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const nav = useNavigation();
  const [params] = useSearchParams();
  const formRef = useRef<HTMLFormElement>(null);
  const b = loaderData.business;
  const a = actionData as { intent?: string; saved?: boolean; needsReauth?: boolean; errors?: Record<string, string>; values?: Record<string, string> } | undefined;
  const bizErrors = a?.intent === "business" ? (a.errors ?? {}) : {};
  const v = (k: string, fallback: string | number | null | undefined) => (a?.intent === "business" && a.values ? a.values[k] : fallback ?? "") ?? "";

  return (
    <div className="space-y-8">
      <PageHeader title={t("settings.title")} />

      {params.get("welcome") ? <Notice tone="success">{t("settings.welcome")}</Notice> : null}

      <div className="grid gap-3 md:grid-cols-2 lg:hidden">
        <Link to="/clients" className="card flex items-center justify-between p-4">
          <span className="flex items-center gap-3"><Users size={20} aria-hidden /> {t("nav.clients")}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
        <Link to="/settings/security" className="card flex items-center justify-between p-4">
          <span className="flex items-center gap-3"><Shield size={20} aria-hidden /> {t("security.title")}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
      </div>
      <p className="hidden lg:block">
        <Link to="/settings/security" className="link">{t("settings.securityLink")}</Link>
      </p>

      <Card>
        <h2 className="text-heading">{t("settings.business")}</h2>
        <p className="mt-1 text-ink-muted">{t("settings.businessIntro")}</p>
        <Form method="post" ref={formRef} className="mt-6 space-y-6" noValidate>
          <CsrfInput />
          <input type="hidden" name="intent" value="business" />
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label={t("settings.legalName")} name="legalName" defaultValue={v("legalName", b?.legalName)} error={bizErrors.legalName} hint={t("settings.legalNameHint")} required />
            <TextField label={t("settings.tradeName")} name="tradeName" defaultValue={v("tradeName", b?.tradeName)} error={bizErrors.tradeName} hint={t("settings.tradeNameHint")} />
            <TextField label={t("clients.street")} name="street" defaultValue={v("street", b?.street)} error={bizErrors.street} required className="md:col-span-2" />
            <TextField label={t("clients.postalCode")} name="postalCode" defaultValue={v("postalCode", b?.postalCode)} error={bizErrors.postalCode} required />
            <TextField label={t("clients.city")} name="city" defaultValue={v("city", b?.city)} error={bizErrors.city} required />
            <TextField label={t("settings.enterpriseNumber")} name="enterpriseNumber" defaultValue={v("enterpriseNumber", b?.enterpriseNumber)} error={bizErrors.enterpriseNumber} hint={t("settings.enterpriseNumberHint")} required />
            <div className="self-end pb-2">
              <CheckboxField label={t("settings.vatRegistered")} name="vatRegistered" defaultChecked={b ? b.vatRegistered : true} hint={t("settings.vatRegisteredHint")} />
            </div>
            <TextField label={t("settings.iban")} name="iban" defaultValue={v("iban", b?.iban)} error={bizErrors.iban} required autoComplete="off" />
            <TextField label={t("settings.bic")} name="bic" defaultValue={v("bic", b?.bic)} error={bizErrors.bic} />
            <TextField label={t("settings.email")} name="email" type="email" defaultValue={v("email", b?.email)} error={bizErrors.email} hint={t("settings.emailHint")} required />
            <TextField label={t("clients.phone")} name="phone" defaultValue={v("phone", b?.phone)} error={bizErrors.phone} />
            <TextField label={t("settings.website")} name="website" defaultValue={v("website", b?.website)} error={bizErrors.website} />
            <TextField label={t("settings.paymentTerms")} name="paymentTermsDays" type="number" min={0} max={120} defaultValue={v("paymentTermsDays", b?.paymentTermsDays ?? 30)} error={bizErrors.paymentTermsDays} />
          </div>

          <fieldset className="space-y-3">
            <legend className="text-title font-semibold">{t("settings.vatTitle")}</legend>
            <SelectField label={t("settings.vatRegime")} name="vatRegime" defaultValue={v("vatRegime", b?.vatRegime ?? "exempt_small")}>
              <option value="exempt_small">{t("settings.vatExempt")}</option>
              <option value="standard">{t("settings.vatStandard")}</option>
            </SelectField>
            <p className="text-caption text-ink-muted">{t("settings.vatRegimeHint")}</p>
            <TextField label={t("settings.vatRegimeSince")} name="vatRegimeSince" type="date" defaultValue={v("vatRegimeSince", b?.vatRegimeSince ?? loaderData.today)} error={bizErrors.vatRegimeSince} />
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-title font-semibold">{t("settings.accountableTitle")}</legend>
            <CheckboxField label={t("settings.accountableCopy")} name="accountableCopyEnabled" defaultChecked={b?.accountableCopyEnabled ?? false} hint={t("settings.accountableCopyHint")} />
            <TextField label={t("settings.accountableAddress")} name="accountableAddress" type="email" defaultValue={v("accountableAddress", b?.accountableAddress ?? "revenue@accountable.eu")} error={bizErrors.accountableAddress} />
          </fieldset>

          <TextAreaField label={t("settings.footer")} name="invoiceFooter" defaultValue={v("invoiceFooter", b?.invoiceFooter)} hint={t("settings.footerHint")} maxLength={500} />

          {a?.intent === "business" && a.needsReauth ? <StepUpPrompt formRef={formRef} /> : null}
          {a?.intent === "business" && a.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}
          {Object.keys(bizErrors).length ? <Notice tone="danger">{t("common.fixErrors")}</Notice> : null}
          <button type="submit" className="btn btn-primary" disabled={nav.state !== "idle"}>
            {t("common.save")}
          </button>
        </Form>
      </Card>

      <Card>
        <h2 className="text-heading">{t("settings.numberingTitle")}</h2>
        <p className="mt-1 text-ink-muted">{t("settings.numberingIntro", { year: loaderData.year })}</p>
        <Form method="post" className="mt-4 flex flex-wrap items-end gap-3">
          <CsrfInput />
          <input type="hidden" name="intent" value="numbering" />
          <TextField
            label={t("settings.nextInvoice")}
            name="nextInvoice"
            type="number"
            min={loaderData.numbers.invoice}
            max={99999}
            defaultValue={loaderData.numbers.invoice}
            error={a?.intent === "numbering" ? a.errors?.nextInvoice : null}
            hint={t("settings.nextInvoiceHint", { example: `${loaderData.year}-${String(loaderData.numbers.invoice).padStart(4, "0")}` })}
          />
          <button type="submit" className="btn btn-secondary mb-6">{t("common.save")}</button>
        </Form>
        {a?.intent === "numbering" && a.saved ? <Notice tone="success">{t("common.saved")}</Notice> : null}
      </Card>

      <Card>
        <h2 className="text-heading">{t("settings.prefsTitle")}</h2>
        <Form method="post" className="mt-4 grid gap-4 md:grid-cols-2">
          <CsrfInput />
          <input type="hidden" name="intent" value="prefs" />
          <SelectField label={t("settings.language")} name="locale" defaultValue={loaderData.prefs.locale}>
            <option value="nl">Nederlands</option>
            <option value="en">English</option>
          </SelectField>
          <TextField label={t("settings.autoLock")} name="idleTimeoutMinutes" type="number" min={5} max={240} defaultValue={loaderData.prefs.idleTimeoutMinutes} hint={t("settings.autoLockHint")} />
          <div>
            <button type="submit" className="btn btn-secondary">{t("common.save")}</button>
          </div>
        </Form>
        {a?.intent === "prefs" && a.saved ? <div className="mt-4"><Notice tone="success">{t("common.saved")}</Notice></div> : null}
      </Card>
    </div>
  );
}
