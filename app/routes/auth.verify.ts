// Verifies WebAuthn responses and creates sessions.
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Route } from "./+types/auth.verify";
import {
  clearChallengeCookie,
  createOwner,
  regenerateRecoveryCodes,
  savePasskey,
  verifyAuthentication,
  verifyRegistration,
} from "~/server/auth.server";
import { createSession, getAuth, hasFreshAuth, markReauth, revokeSession } from "~/server/session.server";
import { checkCsrfHeader, jsonError, readJson } from "~/server/json.server";
import { rateLimit } from "~/server/rate-limit.server";
import { nicknameSchema, setupStartSchema } from "~/server/validation.server";
import { audit } from "~/server/audit.server";
import { db } from "~/server/db.server";
import { sendSecurityAlert } from "~/server/mail.server";
import { safeRedirect } from "~/lib/safe-redirect";

export async function loader() {
  return new Response("Method not allowed", { status: 405 });
}

function guessNickname(userAgent: string | null, providerName: string | null): string {
  if (providerName) return providerName.slice(0, 60);
  const ua = userAgent ?? "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Passkey";
}

export async function action({ request, context }: Route.ActionArgs) {
  const ip = context.ip ?? "unknown";
  if (!rateLimit(`auth-verify:${ip}`, 20, 60_000)) return jsonError(429, "rate_limited");
  const body = await readJson(request, 64_000);
  if (!body || typeof body.response !== "object" || body.response === null) return jsonError(400, "bad_request");
  const ua = request.headers.get("User-Agent");
  const headers = new Headers({ "Set-Cookie": clearChallengeCookie() });

  switch (body.purpose) {
    case "login": {
      const result = await verifyAuthentication(request, "login", null, body.response as AuthenticationResponseJSON);
      if (!result) {
        await db.transaction((tx) => audit(tx, { action: "auth.login_failed", ip, actor: "system" }));
        return jsonError(401, "failed", headers);
      }
      const created = await db.transaction(async (tx) => {
        const s = await createSession(tx, result.userId, { userAgent: ua });
        await audit(tx, { action: "auth.login", entity: "passkey", entityId: result.passkeyId, ip, summary: { passkey: result.nickname } });
        return s;
      });
      headers.append("Set-Cookie", created.setCookie);
      void sendSecurityAlert(
        "nieuwe aanmelding / new sign-in",
        `Er is net aangemeld op Nisaba met passkey "${result.nickname}".\nSomeone just signed in to Nisaba with passkey "${result.nickname}".\n\nWas jij dit niet? Meld je aan en kies "Overal afmelden" bij Beveiliging.`,
      );
      return Response.json({ ok: true, redirect: safeRedirect(body.next, "/") }, { headers });
    }

    case "reauth": {
      const auth = await getAuth(request);
      if (!auth || auth.session.restricted || !checkCsrfHeader(request, auth)) return jsonError(401, "unauthorized", headers);
      const result = await verifyAuthentication(request, "reauth", auth.session.id, body.response as AuthenticationResponseJSON, auth.user.id);
      if (!result) return jsonError(401, "failed", headers);
      await markReauth(auth.session.id);
      return Response.json({ ok: true }, { headers });
    }

    case "setup": {
      const parsed = setupStartSchema.safeParse(body);
      if (!parsed.success) return jsonError(400, "bad_request", headers);
      const cred = await verifyRegistration(request, "setup", null, body.response as RegistrationResponseJSON);
      if (!cred) return jsonError(401, "failed", headers);
      const nickname = guessNickname(ua, cred.providerName);
      const outcome = await db.transaction(async (tx) => {
        const user = await createOwner(tx, parsed.data.token, {
          displayName: parsed.data.displayName,
          email: parsed.data.email,
          locale: parsed.data.locale,
        }, cred, nickname);
        if (!user) return null;
        const recoveryCodes = await regenerateRecoveryCodes(tx, user.id);
        const s = await createSession(tx, user.id, { userAgent: ua });
        await audit(tx, { action: "auth.owner_created", entity: "app_user", entityId: user.id, ip, summary: { passkey: nickname } });
        return { recoveryCodes, setCookie: s.setCookie };
      });
      if (!outcome) return jsonError(410, "expired", headers);
      headers.append("Set-Cookie", outcome.setCookie);
      return Response.json({ ok: true, recoveryCodes: outcome.recoveryCodes }, { headers });
    }

    case "add-passkey": {
      const auth = await getAuth(request);
      if (!auth || !checkCsrfHeader(request, auth)) return jsonError(401, "unauthorized", headers);
      if (!auth.session.restricted && !hasFreshAuth(auth.session)) return jsonError(403, "reauth_required", headers);
      const cred = await verifyRegistration(request, "add-passkey", auth.session.id, body.response as RegistrationResponseJSON);
      if (!cred) return jsonError(401, "failed", headers);
      const requested = nicknameSchema.safeParse(body.nickname);
      const nickname = requested.success ? requested.data : guessNickname(ua, cred.providerName);
      const wasRestricted = auth.session.restricted;
      const fresh = await db.transaction(async (tx) => {
        await savePasskey(tx, auth.user.id, cred, nickname);
        await audit(tx, { action: "auth.passkey_added", entity: "passkey", entityId: cred.id, ip, summary: { passkey: nickname, afterRecovery: wasRestricted } });
        if (wasRestricted) {
          // Leave the limited recovery session behind and start a normal one.
          await revokeSession(tx, auth.session.id);
          return createSession(tx, auth.user.id, { userAgent: ua });
        }
        return null;
      });
      if (fresh) headers.append("Set-Cookie", fresh.setCookie);
      void sendSecurityAlert(
        "nieuwe passkey toegevoegd / new passkey added",
        `Er is een nieuwe passkey "${nickname}" toegevoegd aan je Nisaba-account.\nA new passkey "${nickname}" was added to your Nisaba account.`,
      );
      return Response.json({ ok: true, redirect: wasRestricted ? "/settings/security" : null }, { headers });
    }

    default:
      return jsonError(400, "bad_request", headers);
  }
}

