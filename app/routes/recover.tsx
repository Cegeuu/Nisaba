import { useTranslation } from "react-i18next";
import { Form, Link, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/recover";
import { AuthShell } from "~/components/AuthShell";
import { Notice, TextField } from "~/components/ui";
import { redeemRecoveryCode } from "~/server/auth.server";
import { createSession } from "~/server/session.server";
import { rateLimit } from "~/server/rate-limit.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";
import { sendSecurityAlert } from "~/server/mail.server";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function action({ request, context }: Route.ActionArgs) {
  const ip = context.ip ?? "unknown";
  // At most 5 tries per hour per address, and 20 per hour overall.
  if (!rateLimit(`recover:${ip}`, 5, 3_600_000) || !rateLimit("recover:all", 20, 3_600_000)) {
    return { error: "rate_limited" as const };
  }
  const form = await request.formData();
  const code = String(form.get("code") ?? "").slice(0, 40);
  const userId = await redeemRecoveryCode(code);
  if (!userId) {
    await db.transaction((tx) => audit(tx, { action: "auth.recovery_failed", actor: "system", ip }));
    return { error: "invalid_code" as const };
  }
  const s = await db.transaction(async (tx) => {
    await audit(tx, { action: "auth.recovery_used", entity: "app_user", entityId: userId, ip });
    return createSession(tx, userId, { restricted: true, userAgent: request.headers.get("User-Agent") });
  });
  void sendSecurityAlert(
    "herstelcode gebruikt / recovery code used",
    "Er is net een herstelcode gebruikt om aan te melden op Nisaba.\nA recovery code was just used to sign in to Nisaba.",
  );
  return redirect("/recover/passkey", { headers: { "Set-Cookie": s.setCookie } });
}

export default function Recover({ actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const nav = useNavigation();
  return (
    <AuthShell>
      <Form method="post" className="space-y-4">
        <div>
          <h1 className="text-heading">{t("recover.title")}</h1>
          <p className="mt-2 text-ink-muted">{t("recover.body")}</p>
        </div>
        <TextField label={t("recover.code")} name="code" required autoComplete="one-time-code" placeholder="XXXXX-XXXXX-XXXXX" maxLength={40} />
        {actionData?.error ? <Notice tone="danger">{t(`recover.errors.${actionData.error}`)}</Notice> : null}
        <button type="submit" className="btn btn-primary w-full" disabled={nav.state !== "idle"}>
          {t("recover.button")}
        </button>
        <p className="text-center text-label">
          <Link to="/login" className="link">
            {t("recover.back")}
          </Link>
        </p>
      </Form>
    </AuthShell>
  );
}
