import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, redirect, useRevalidator, useSubmit } from "react-router";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { Fingerprint, KeyRound, Laptop } from "lucide-react";
import type { Route } from "./+types/settings.security";
import { Badge, Card, CsrfInput, Notice, PageHeader, useCsrf } from "~/components/ui";
import { StepUpPrompt } from "~/components/StepUp";
import { RecoveryCodes } from "~/components/RecoveryCodes";
import { clearCookieHeader, hasFreshAuth, requireAuth, requireMutation, revokeOtherSessions, revokeSession, SESSION_COOKIE } from "~/server/session.server";
import { regenerateRecoveryCodes, remainingRecoveryCodes } from "~/server/auth.server";
import { audit, verifyAuditChain } from "~/server/audit.server";
import { db } from "~/server/db.server";
import { auditEvent, passkey, session } from "~/server/schema";
import { register } from "~/lib/passkey";
import { formatDateTime } from "~/lib/format";
import { useRootData } from "~/root";

export const meta: Route.MetaFunction = () => [{ title: "Nisaba" }];

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request);
  const [passkeys, sessions, events, codesLeft, brokenAt] = await Promise.all([
    db.select({ id: passkey.id, nickname: passkey.nickname, createdAt: passkey.createdAt, lastUsedAt: passkey.lastUsedAt, backedUp: passkey.backedUp }).from(passkey).where(eq(passkey.userId, auth.user.id)),
    db
      .select({ id: session.id, userAgent: session.userAgent, createdAt: session.createdAt, lastSeenAt: session.lastSeenAt })
      .from(session)
      .where(and(eq(session.userId, auth.user.id), isNull(session.revokedAt), gt(session.expiresAt, new Date())))
      .orderBy(desc(session.lastSeenAt)),
    db.select({ id: auditEvent.id, at: auditEvent.at, action: auditEvent.action, ip: auditEvent.ip }).from(auditEvent).orderBy(desc(auditEvent.id)).limit(30),
    remainingRecoveryCodes(auth.user.id),
    verifyAuditChain(),
  ]);
  return { passkeys, sessions, events, codesLeft, chainOk: brokenAt === null, currentSessionId: auth.session.id };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { form, session: current, user } = await requireMutation(request);
  const intent = String(form.get("intent"));
  const ip = context.ip;

  switch (intent) {
    case "revoke-session": {
      const id = String(form.get("sessionId"));
      await db.transaction(async (tx) => {
        await tx.update(session).set({ revokedAt: new Date() }).where(and(eq(session.id, id), eq(session.userId, user.id)));
        await audit(tx, { action: "auth.session_revoked", entity: "session", entityId: id, ip });
      });
      return { intent, ok: true };
    }
    case "revoke-others": {
      await db.transaction(async (tx) => {
        await revokeOtherSessions(tx, user.id, current.id);
        await audit(tx, { action: "auth.signed_out_everywhere", ip });
      });
      return { intent, ok: true };
    }
    case "remove-passkey": {
      const id = String(form.get("passkeyId"));
      if (!hasFreshAuth(current)) return { intent, needsReauth: true, passkeyId: id };
      const all = await db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, user.id));
      if (all.length <= 1) return { intent, error: "last_passkey" };
      await db.transaction(async (tx) => {
        await tx.delete(passkey).where(and(eq(passkey.id, id), eq(passkey.userId, user.id)));
        await audit(tx, { action: "auth.passkey_removed", entity: "passkey", entityId: id, ip });
      });
      return { intent, ok: true };
    }
    case "new-codes": {
      if (!hasFreshAuth(current)) return { intent, needsReauth: true };
      const codes = await db.transaction(async (tx) => {
        const c = await regenerateRecoveryCodes(tx, user.id);
        await audit(tx, { action: "auth.recovery_codes_regenerated", ip });
        return c;
      });
      return { intent, codes };
    }
    case "sign-out-all": {
      await db.transaction(async (tx) => {
        await revokeOtherSessions(tx, user.id, current.id);
        await revokeSession(tx, current.id);
        await audit(tx, { action: "auth.signed_out_everywhere", ip });
      });
      return redirect("/login", { headers: { "Set-Cookie": clearCookieHeader(SESSION_COOKIE) } });
    }
    default:
      return { intent, error: "unknown" };
  }
}

function deviceName(ua: string | null): string {
  if (!ua) return "?";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "?";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return browser ? `${browser} · ${os}` : os;
}

export default function Security({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const lang = useRootData()?.lang ?? "nl";
  const csrf = useCsrf();
  const revalidator = useRevalidator();
  const a = actionData as { intent?: string; needsReauth?: boolean; codes?: string[]; error?: string; ok?: boolean; passkeyId?: string } | undefined;
  const submit = useSubmit();
  const [nickname, setNickname] = useState("");
  const codesRef = useRef<HTMLFormElement>(null);
  const [adding, setAdding] = useState<"idle" | "reauth" | "busy">("idle");
  const [addError, setAddError] = useState<string | null>(null);
  const [codesHidden, setCodesHidden] = useState(false);

  async function addPasskey() {
    setAddError(null);
    setAdding("busy");
    const result = await register("add-passkey", nickname.trim() ? { nickname: nickname.trim() } : {}, csrf);
    if (result.ok) {
      setAdding("idle");
      setNickname("");
      revalidator.revalidate();
    } else if (result.error === "reauth_required") {
      setAdding("reauth");
    } else {
      setAdding("idle");
      setAddError(result.error);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader title={t("security.title")} eyebrow={t("settings.title")} />

      {!loaderData.chainOk ? <Notice tone="danger">{t("security.chainBroken")}</Notice> : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading">{t("security.passkeys")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="pk-name" className="sr-only">{t("security.nicknamePrompt")}</label>
            <input id="pk-name" className="input w-48" placeholder={t("security.nicknamePrompt")} value={nickname} maxLength={60} onChange={(e) => setNickname(e.target.value)} />
            <button type="button" className="btn btn-secondary" onClick={addPasskey} disabled={adding === "busy"}>
              <Fingerprint size={18} aria-hidden /> {t("security.addPasskey")}
            </button>
          </div>
        </div>
        <p className="mt-1 text-ink-muted">{t("security.passkeysIntro")}</p>
        {adding === "reauth" ? (
          <div className="mt-4">
            <StepUpPrompt onDone={() => void addPasskey()} />
          </div>
        ) : null}
        {addError ? <div className="mt-4"><Notice tone="danger">{t(`passkey.errors.${addError}`)}</Notice></div> : null}
        {loaderData.passkeys.length < 2 ? <div className="mt-4"><Notice tone="warning">{t("security.addSecond")}</Notice></div> : null}
        <ul className="mt-4 divide-y divide-line">
          {loaderData.passkeys.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex items-center gap-3">
                <KeyRound size={20} aria-hidden className="text-ink-muted" />
                <span>
                  <span className="font-semibold">{p.nickname}</span>
                  <span className="block text-caption text-ink-muted">
                    {t("security.added", { date: formatDateTime(p.createdAt, lang) })}
                    {p.lastUsedAt ? ` · ${t("security.lastUsed", { date: formatDateTime(p.lastUsedAt, lang) })}` : ""}
                  </span>
                </span>
              </span>
              <Form method="post">
                <CsrfInput />
                <input type="hidden" name="intent" value="remove-passkey" />
                <input type="hidden" name="passkeyId" value={p.id} />
                <button type="submit" className="btn btn-ghost" disabled={loaderData.passkeys.length <= 1}>
                  {t("security.remove")}
                </button>
              </Form>
            </li>
          ))}
        </ul>
        {a?.intent === "remove-passkey" && a.needsReauth && a.passkeyId ? (
          <StepUpPrompt onDone={() => submit({ _csrf: csrf ?? "", intent: "remove-passkey", passkeyId: a.passkeyId! }, { method: "post" })} />
        ) : null}
        {a?.intent === "remove-passkey" && a.error ? <Notice tone="danger">{t(`security.errors.${a.error}`)}</Notice> : null}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading">{t("security.sessions")}</h2>
          <Form method="post">
            <CsrfInput />
            <input type="hidden" name="intent" value="revoke-others" />
            <button type="submit" className="btn btn-secondary" disabled={loaderData.sessions.length <= 1}>
              {t("security.signOutOthers")}
            </button>
          </Form>
        </div>
        <ul className="mt-4 divide-y divide-line">
          {loaderData.sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex items-center gap-3">
                <Laptop size={20} aria-hidden className="text-ink-muted" />
                <span>
                  <span className="font-semibold">{deviceName(s.userAgent)}</span>{" "}
                  {s.id === loaderData.currentSessionId ? <Badge tone="lapis">{t("security.thisDevice")}</Badge> : null}
                  <span className="block text-caption text-ink-muted">{t("security.lastSeen", { date: formatDateTime(s.lastSeenAt, lang) })}</span>
                </span>
              </span>
              {s.id !== loaderData.currentSessionId ? (
                <Form method="post">
                  <CsrfInput />
                  <input type="hidden" name="intent" value="revoke-session" />
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button type="submit" className="btn btn-ghost">{t("security.signOut")}</button>
                </Form>
              ) : null}
            </li>
          ))}
        </ul>
        <Form method="post" className="mt-4">
          <CsrfInput />
          <input type="hidden" name="intent" value="sign-out-all" />
          <button type="submit" className="btn btn-danger">{t("security.signOutEverywhere")}</button>
        </Form>
      </Card>

      <Card>
        <h2 className="text-heading">{t("security.recoveryTitle")}</h2>
        <p className="mt-1 text-ink-muted">{t("security.recoveryLeft", { count: loaderData.codesLeft })}</p>
        {a?.intent === "new-codes" && a.codes && !codesHidden ? (
          <div className="mt-4">
            <RecoveryCodes codes={a.codes} doneLabel={t("common.done")} onDone={() => setCodesHidden(true)} />
          </div>
        ) : (
          <Form method="post" ref={codesRef} className="mt-4">
            <CsrfInput />
            <input type="hidden" name="intent" value="new-codes" />
            <button type="submit" className="btn btn-secondary">{t("security.newCodes")}</button>
          </Form>
        )}
        {a?.intent === "new-codes" && a.needsReauth ? <div className="mt-4"><StepUpPrompt formRef={codesRef} /></div> : null}
      </Card>

      <Card>
        <h2 className="text-heading">{t("security.activity")}</h2>
        <p className="mt-1 text-ink-muted">{loaderData.chainOk ? t("security.chainOk") : t("security.chainBroken")}</p>
        <ul className="mt-4 divide-y divide-line text-label">
          {loaderData.events.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{t(`audit.${e.action.replace(".", "_")}`, { defaultValue: e.action })}</span>
              <span className="tabular text-ink-muted">{formatDateTime(e.at, lang)}{e.ip ? ` · ${e.ip}` : ""}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
