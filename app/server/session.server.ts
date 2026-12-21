// Server-side sessions. The browser holds an opaque random token in a
// __Host- cookie; the database only stores its SHA-256 hash.
import { createHmac } from "node:crypto";
import { and, eq, isNull, ne } from "drizzle-orm";
import { redirect } from "react-router";
import { appUser, session } from "./schema";
import { db, type DbOrTx } from "./db.server";
import { env } from "./env.server";
import { randomToken, safeEqual, sha256 } from "./crypto.server";

export const SESSION_COOKIE = "__Host-nisaba_session";
export const ABSOLUTE_LIFETIME_MS = 12 * 60 * 60 * 1000;
export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

export type SessionRow = typeof session.$inferSelect;
export type UserRow = typeof appUser.$inferSelect;
export interface AuthContext {
  session: SessionRow;
  user: UserRow;
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookieHeader(name: string, value: string, maxAgeSeconds: number): string {
  // Secure + HttpOnly + SameSite=Strict + Path=/ and no Domain: required by the __Host- prefix.
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearCookieHeader(name: string): string {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

export async function createSession(
  tx: DbOrTx,
  userId: string,
  opts: { restricted?: boolean; userAgent?: string | null } = {},
): Promise<{ token: string; sessionId: string; setCookie: string }> {
  const token = randomToken(32); // 256 bits
  const now = new Date();
  const [row] = await tx
    .insert(session)
    .values({
      tokenHash: sha256(token),
      userId,
      expiresAt: new Date(now.getTime() + ABSOLUTE_LIFETIME_MS),
      reauthAt: now,
      restricted: opts.restricted ?? false,
      userAgent: opts.userAgent?.slice(0, 300) ?? null,
    })
    .returning({ id: session.id });
  return {
    token,
    sessionId: row!.id,
    setCookie: cookieHeader(SESSION_COOKIE, token, ABSOLUTE_LIFETIME_MS / 1000),
  };
}

/** Looks up the session for a request. Expired, idle or revoked sessions return null. */
export async function getAuth(request: Request): Promise<AuthContext | null> {
  const token = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  if (!token || token.length > 100) return null;
  const rows = await db
    .select({ session, user: appUser })
    .from(session)
    .innerJoin(appUser, eq(appUser.id, session.userId))
    .where(and(eq(session.tokenHash, sha256(token)), isNull(session.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const now = Date.now();
  const idleMs = row.user.idleTimeoutMinutes * 60 * 1000;
  if (row.session.expiresAt.getTime() <= now || now - row.session.lastSeenAt.getTime() > idleMs) {
    await db.update(session).set({ revokedAt: new Date() }).where(eq(session.id, row.session.id));
    return null;
  }
  // Only write "last seen" once a minute to keep reads cheap.
  if (now - row.session.lastSeenAt.getTime() > 60_000) {
    await db.update(session).set({ lastSeenAt: new Date() }).where(eq(session.id, row.session.id));
  }
  return row;
}

/** For pages that need a signed-in owner. Restricted (recovery) sessions may only add a passkey. */
export async function requireAuth(request: Request, opts: { allowRestricted?: boolean } = {}): Promise<AuthContext> {
  const auth = await getAuth(request);
  if (!auth) {
    const url = new URL(request.url);
    const next = url.pathname + url.search;
    throw redirect(`/login${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`);
  }
  if (auth.session.restricted && !opts.allowRestricted) throw redirect("/recover/passkey");
  return auth;
}

export function hasFreshAuth(s: SessionRow): boolean {
  return !!s.reauthAt && Date.now() - s.reauthAt.getTime() < STEP_UP_WINDOW_MS;
}

export async function markReauth(sessionId: string) {
  await db.update(session).set({ reauthAt: new Date() }).where(eq(session.id, sessionId));
}

export async function revokeSession(tx: DbOrTx, sessionId: string) {
  await tx.update(session).set({ revokedAt: new Date() }).where(eq(session.id, sessionId));
}

export async function revokeOtherSessions(tx: DbOrTx, userId: string, keepSessionId: string) {
  await tx
    .update(session)
    .set({ revokedAt: new Date() })
    .where(and(eq(session.userId, userId), ne(session.id, keepSessionId), isNull(session.revokedAt)));
}

/** Per-session form token (HMAC of the session id), checked on every state-changing action. */
export function csrfToken(sessionId: string): string {
  return createHmac("sha256", env().masterKey).update(`csrf:${sessionId}`).digest("base64url");
}

export function verifyCsrf(sessionId: string, token: FormDataEntryValue | null): boolean {
  return typeof token === "string" && safeEqual(token, csrfToken(sessionId));
}

/**
 * Standard guard for actions: signed-in owner, valid form token. Returns the
 * parsed form so the action doesn't read the body twice.
 */
export async function requireMutation(
  request: Request,
  opts: { allowRestricted?: boolean } = {},
): Promise<AuthContext & { form: FormData }> {
  const auth = await requireAuth(request, opts);
  const form = await request.formData();
  if (!verifyCsrf(auth.session.id, form.get("_csrf"))) {
    throw new Response("Invalid form token", { status: 403 });
  }
  return { ...auth, form };
}

export function clientIp(context: unknown): string | null {
  const c = context as { ip?: string } | undefined;
  return c?.ip ?? null;
}
