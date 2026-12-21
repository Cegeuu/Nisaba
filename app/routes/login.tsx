import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, redirect, useSearchParams } from "react-router";
import { Fingerprint } from "lucide-react";
import type { Route } from "./+types/login";
import { AuthShell } from "~/components/AuthShell";
import { Notice } from "~/components/ui";
import { authenticate } from "~/lib/passkey";
import { getAuth } from "~/server/session.server";
import { ownerExists } from "~/server/auth.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await getAuth(request);
  if (auth && !auth.session.restricted) throw redirect("/");
  return { hasOwner: await ownerExists() };
}

export default function Login({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    const result = await authenticate<{ redirect: string }>("login", { next: params.get("next") });
    if (result.ok) {
      // Full navigation so every loader sees the new session.
      window.location.assign(result.redirect);
      return;
    }
    setBusy(false);
    setError(result.error);
  }

  return (
    <AuthShell>
      <h1 className="text-heading">{t("login.title")}</h1>
      <p className="mt-2 text-ink-muted">{t("login.body")}</p>
      {!loaderData.hasOwner ? (
        <div className="mt-6">
          <Notice tone="info">{t("login.noOwner")}</Notice>
        </div>
      ) : null}
      {error ? (
        <div className="mt-6">
          <Notice tone="danger">{t(`passkey.errors.${error}`)}</Notice>
        </div>
      ) : null}
      <button type="button" className="btn btn-primary mt-6 w-full" onClick={signIn} disabled={busy || !loaderData.hasOwner}>
        <Fingerprint size={20} aria-hidden />
        {busy ? t("login.waiting") : t("login.button")}
      </button>
      <p className="mt-6 text-center text-label text-ink-muted">
        <Link to="/recover" className="link">
          {t("login.lostPasskey")}
        </Link>
      </p>
    </AuthShell>
  );
}
