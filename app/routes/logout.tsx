import { redirect } from "react-router";
import type { Route } from "./+types/logout";
import { clearCookieHeader, getAuth, revokeSession, SESSION_COOKIE, verifyCsrf } from "~/server/session.server";
import { db } from "~/server/db.server";
import { audit } from "~/server/audit.server";

export async function loader() {
  return redirect("/");
}

export async function action({ request, context }: Route.ActionArgs) {
  const auth = await getAuth(request);
  if (auth) {
    const form = await request.formData();
    if (!verifyCsrf(auth.session.id, form.get("_csrf"))) throw new Response("Invalid form token", { status: 403 });
    await db.transaction(async (tx) => {
      await revokeSession(tx, auth.session.id);
      await audit(tx, { action: "auth.logout", ip: context.ip });
    });
  }
  return redirect("/login", { headers: { "Set-Cookie": clearCookieHeader(SESSION_COOKIE) } });
}
