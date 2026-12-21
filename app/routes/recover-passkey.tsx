import { useState } from "react";
import { useTranslation } from "react-i18next";
import { redirect } from "react-router";
import { Fingerprint } from "lucide-react";
import type { Route } from "./+types/recover-passkey";
import { AuthShell } from "~/components/AuthShell";
import { Notice } from "~/components/ui";
import { register } from "~/lib/passkey";
import { csrfToken, requireAuth } from "~/server/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request, { allowRestricted: true });
  if (!auth.session.restricted) throw redirect("/settings/security");
  return { csrf: csrfToken(auth.session.id) };
}

export default function RecoverPasskey({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    const result = await register<{ redirect: string | null }>("add-passkey", {}, loaderData.csrf);
    if (result.ok) {
      window.location.assign(result.redirect ?? "/settings/security");
      return;
    }
    setBusy(false);
    setError(result.error);
  }

  return (
    <AuthShell>
      <h1 className="text-heading">{t("recoverPasskey.title")}</h1>
      <p className="mt-2 text-ink-muted">{t("recoverPasskey.body")}</p>
      {error ? (
        <div className="mt-4">
          <Notice tone="danger">{t(`passkey.errors.${error}`)}</Notice>
        </div>
      ) : null}
      <button type="button" className="btn btn-primary mt-6 w-full" onClick={add} disabled={busy}>
        <Fingerprint size={20} aria-hidden /> {t("recoverPasskey.button")}
      </button>
    </AuthShell>
  );
}
