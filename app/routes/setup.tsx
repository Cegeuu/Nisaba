import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Fingerprint } from "lucide-react";
import type { Route } from "./+types/setup";
import { AuthShell } from "~/components/AuthShell";
import { Notice, SelectField, TextField } from "~/components/ui";
import { RecoveryCodes } from "~/components/RecoveryCodes";
import { register } from "~/lib/passkey";
import { isSetupTokenValid } from "~/server/auth.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ params }: Route.LoaderArgs) {
  return { valid: await isSetupTokenValid(params.token) };
}

export default function Setup({ loaderData, params }: Route.ComponentProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"details" | "codes">("details");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);

  if (!loaderData.valid) {
    return (
      <AuthShell>
        <h1 className="text-heading">{t("setup.expiredTitle")}</h1>
        <p className="mt-2 text-ink-muted">{t("setup.expiredBody")}</p>
      </AuthShell>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const result = await register<{ recoveryCodes: string[] }>("setup", {
      token: params.token,
      displayName: String(form.get("displayName") ?? ""),
      email: String(form.get("email") ?? ""),
      locale: String(form.get("locale") ?? "nl"),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCodes(result.recoveryCodes);
    setStep("codes");
  }

  return (
    <AuthShell>
      {step === "details" ? (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <h1 className="text-heading">{t("setup.title")}</h1>
            <p className="mt-2 text-ink-muted">{t("setup.body")}</p>
          </div>
          <TextField label={t("setup.name")} name="displayName" required maxLength={120} autoComplete="name" />
          <TextField label={t("setup.email")} name="email" type="email" required maxLength={254} autoComplete="email" hint={t("setup.emailHint")} />
          <SelectField label={t("setup.language")} name="locale" defaultValue="nl">
            <option value="nl">Nederlands</option>
            <option value="en">English</option>
          </SelectField>
          {error ? <Notice tone="danger">{t(`passkey.errors.${error}`)}</Notice> : null}
          <button type="submit" className="btn btn-primary w-full" disabled={busy}>
            <Fingerprint size={20} aria-hidden /> {busy ? t("login.waiting") : t("setup.createPasskey")}
          </button>
        </form>
      ) : (
        <RecoveryCodes codes={codes} doneLabel={t("setup.continue")} onDone={() => window.location.assign("/settings?welcome=1")} />
      )}
    </AuthShell>
  );
}
