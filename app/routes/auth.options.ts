// Returns WebAuthn options for sign-in, step-up, setup and adding a passkey.
import type { Route } from "./+types/auth.options";
import { authenticationOptions, isSetupTokenValid, registrationOptions } from "~/server/auth.server";
import { getAuth, hasFreshAuth } from "~/server/session.server";
import { checkCsrfHeader, jsonError, readJson } from "~/server/json.server";
import { rateLimit } from "~/server/rate-limit.server";
import { setupStartSchema } from "~/server/validation.server";

export async function loader() {
  return new Response("Method not allowed", { status: 405 });
}

export async function action({ request, context }: Route.ActionArgs) {
  const ip = context.ip ?? "unknown";
  if (!rateLimit(`auth-options:${ip}`, 30, 60_000)) return jsonError(429, "rate_limited");
  const body = await readJson(request);
  if (!body) return jsonError(400, "bad_request");

  switch (body.purpose) {
    case "login": {
      const { options, setCookie } = await authenticationOptions("login", null);
      return Response.json(options, { headers: { "Set-Cookie": setCookie } });
    }
    case "reauth": {
      const auth = await getAuth(request);
      if (!auth || auth.session.restricted || !checkCsrfHeader(request, auth)) return jsonError(401, "unauthorized");
      const { options, setCookie } = await authenticationOptions("reauth", auth.session.id, auth.user.id);
      return Response.json(options, { headers: { "Set-Cookie": setCookie } });
    }
    case "setup": {
      const parsed = setupStartSchema.safeParse(body);
      if (!parsed.success) return jsonError(400, "bad_request");
      if (!(await isSetupTokenValid(parsed.data.token))) return jsonError(410, "expired");
      const { options, setCookie } = await registrationOptions({
        purpose: "setup",
        sessionId: null,
        userName: parsed.data.email,
        displayName: parsed.data.displayName,
      });
      return Response.json(options, { headers: { "Set-Cookie": setCookie } });
    }
    case "add-passkey": {
      const auth = await getAuth(request);
      if (!auth || !checkCsrfHeader(request, auth)) return jsonError(401, "unauthorized");
      // Adding a sign-in method is sensitive: needs a fresh passkey touch, unless she
      // just came in with a recovery code (then this is the only thing she may do).
      if (!auth.session.restricted && !hasFreshAuth(auth.session)) return jsonError(403, "reauth_required");
      const { options, setCookie } = await registrationOptions({
        purpose: "add-passkey",
        sessionId: auth.session.id,
        userId: auth.user.id,
        userName: auth.user.email,
        displayName: auth.user.displayName,
      });
      return Response.json(options, { headers: { "Set-Cookie": setCookie } });
    }
    default:
      return jsonError(400, "bad_request");
  }
}
