// Passkey (WebAuthn) sign-in, owner setup, step-up re-auth and recovery codes.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { appUser, authChallenge, passkey, recoveryCode, setupToken } from "./schema";
import { db, type DbOrTx } from "./db.server";
import { env } from "./env.server";
import { sha256 } from "./crypto.server";
import { clearCookieHeader, cookieHeader, parseCookies } from "./session.server";

export const CHALLENGE_COOKIE = "__Host-nisaba_challenge";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RP_NAME = "Nisaba";

export type ChallengePurpose = "setup" | "login" | "reauth" | "add-passkey";

// ---------------------------------------------------------------------------
// Challenges: single use, five minutes, bound to a cookie (and to the session
// for re-auth and adding a passkey).
// ---------------------------------------------------------------------------

async function storeChallenge(challenge: string, purpose: ChallengePurpose, sessionId: string | null) {
  await db.delete(authChallenge).where(lt(authChallenge.expiresAt, new Date()));
  const [row] = await db
    .insert(authChallenge)
    .values({ challenge, purpose, sessionId, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) })
    .returning({ id: authChallenge.id });
  return cookieHeader(CHALLENGE_COOKIE, row!.id, CHALLENGE_TTL_MS / 1000);
}

async function consumeChallenge(request: Request, purpose: ChallengePurpose, sessionId: string | null): Promise<string | null> {
  const id = parseCookies(request.headers.get("Cookie"))[CHALLENGE_COOKIE];
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const [row] = await db
    .delete(authChallenge)
    .where(and(eq(authChallenge.id, id), eq(authChallenge.purpose, purpose), gt(authChallenge.expiresAt, new Date())))
    .returning();
  if (!row) return null;
  if ((row.sessionId ?? null) !== sessionId) return null;
  return row.challenge;
}

export const clearChallengeCookie = () => clearCookieHeader(CHALLENGE_COOKIE);

// ---------------------------------------------------------------------------
// Setup link (created from the server command line)
// ---------------------------------------------------------------------------

export async function ownerExists(): Promise<boolean> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(appUser);
  return (row?.n ?? 0) > 0;
}

export async function isSetupTokenValid(token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return false;
  if (await ownerExists()) return false;
  const [row] = await db
    .select()
    .from(setupToken)
    .where(and(eq(setupToken.tokenHash, sha256(token)), isNull(setupToken.usedAt), gt(setupToken.expiresAt, new Date())));
  return !!row;
}

async function useSetupToken(tx: DbOrTx, token: string): Promise<boolean> {
  const rows = await tx
    .update(setupToken)
    .set({ usedAt: new Date() })
    .where(and(eq(setupToken.tokenHash, sha256(token)), isNull(setupToken.usedAt), gt(setupToken.expiresAt, new Date())))
    .returning({ h: setupToken.tokenHash });
  return rows.length === 1;
}

// ---------------------------------------------------------------------------
// Registration (setup and adding a passkey)
// ---------------------------------------------------------------------------

export async function registrationOptions(opts: {
  purpose: "setup" | "add-passkey";
  sessionId: string | null;
  userId?: string;
  userName: string;
  displayName: string;
}) {
  const existing = opts.userId
    ? await db.select({ id: passkey.id, transports: passkey.transports }).from(passkey).where(eq(passkey.userId, opts.userId))
    : [];
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: env().rpId,
    userName: opts.userName,
    userDisplayName: opts.displayName,
    userID: opts.userId ? Buffer.from(opts.userId.replace(/-/g, ""), "hex") : undefined,
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    timeout: 120_000,
  });
  const setCookie = await storeChallenge(options.challenge, opts.purpose, opts.sessionId);
  return { options, setCookie };
}

export async function verifyRegistration(request: Request, purpose: "setup" | "add-passkey", sessionId: string | null, response: RegistrationResponseJSON) {
  const expectedChallenge = await consumeChallenge(request, purpose, sessionId);
  if (!expectedChallenge) return null;
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: env().appOrigin,
    expectedRPID: env().rpId,
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return null;
  const info = result.registrationInfo;
  return {
    id: info.credential.id,
    publicKey: Buffer.from(info.credential.publicKey),
    counter: info.credential.counter,
    transports: info.credential.transports ?? [],
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
    providerName: firstFriendlyName(info.passkeyProviderMetadata?.friendlyNames),
  };
}

export type VerifiedCredential = NonNullable<Awaited<ReturnType<typeof verifyRegistration>>>;

export async function savePasskey(tx: DbOrTx, userId: string, cred: VerifiedCredential, nickname: string) {
  await tx.insert(passkey).values({
    id: cred.id,
    userId,
    publicKey: cred.publicKey,
    counter: cred.counter,
    transports: cred.transports,
    deviceType: cred.deviceType,
    backedUp: cred.backedUp,
    nickname: nickname.slice(0, 60) || "Passkey",
  });
}

/** Creates the owner account. Returns null if the setup link was used or expired meanwhile. */
export async function createOwner(
  tx: DbOrTx,
  token: string,
  input: { displayName: string; email: string; locale: "nl" | "en" },
  cred: VerifiedCredential,
  nickname: string,
) {
  if (!(await useSetupToken(tx, token))) return null;
  const [user] = await tx.insert(appUser).values(input).returning();
  await savePasskey(tx, user!.id, cred, nickname);
  return user!;
}

// ---------------------------------------------------------------------------
// Authentication (sign-in and step-up)
// ---------------------------------------------------------------------------

export async function authenticationOptions(purpose: "login" | "reauth", sessionId: string | null, userId?: string) {
  const allow = userId
    ? await db.select({ id: passkey.id, transports: passkey.transports }).from(passkey).where(eq(passkey.userId, userId))
    : [];
  const options = await generateAuthenticationOptions({
    rpID: env().rpId,
    userVerification: "required",
    // Sign-in uses discoverable credentials (no user name to type); step-up limits to her own passkeys.
    allowCredentials: allow.map((p) => ({ id: p.id, transports: p.transports as never })),
    timeout: 120_000,
  });
  const setCookie = await storeChallenge(options.challenge, purpose, sessionId);
  return { options, setCookie };
}

export async function verifyAuthentication(
  request: Request,
  purpose: "login" | "reauth",
  sessionId: string | null,
  response: AuthenticationResponseJSON,
  requiredUserId?: string,
) {
  const expectedChallenge = await consumeChallenge(request, purpose, sessionId);
  if (!expectedChallenge || typeof response?.id !== "string") return null;
  const [cred] = await db.select().from(passkey).where(eq(passkey.id, response.id));
  if (!cred) return null;
  if (requiredUserId && cred.userId !== requiredUserId) return null;
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: env().appOrigin,
    expectedRPID: env().rpId,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: new Uint8Array(cred.publicKey),
      counter: cred.counter,
      transports: cred.transports,
    },
  }).catch(() => null);
  if (!result?.verified) return null;
  await db
    .update(passkey)
    .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
    .where(eq(passkey.id, cred.id));
  return { userId: cred.userId, passkeyId: cred.id, nickname: cred.nickname };
}

// ---------------------------------------------------------------------------
// Recovery codes: ten one-time codes, stored as Argon2id hashes
// ---------------------------------------------------------------------------

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

function newRecoveryCode(): string {
  const bytes = randomBytes(15);
  let s = "";
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}`;
}

export function normaliseRecoveryCode(input: string): string {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 15 ? `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}` : s;
}

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

/** Replaces all recovery codes with ten new ones and returns them (shown once). */
export async function regenerateRecoveryCodes(tx: DbOrTx, userId: string): Promise<string[]> {
  const codes = Array.from({ length: 10 }, newRecoveryCode);
  await tx.delete(recoveryCode).where(eq(recoveryCode.userId, userId));
  for (const code of codes) {
    await tx.insert(recoveryCode).values({ userId, codeHash: await argonHash(code, ARGON) });
  }
  return codes;
}

/** Checks a recovery code and marks it used. Returns the user id on success. */
export async function redeemRecoveryCode(input: string): Promise<string | null> {
  const code = normaliseRecoveryCode(input);
  if (!/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(code)) return null;
  const rows = await db.select().from(recoveryCode).where(isNull(recoveryCode.usedAt));
  for (const row of rows) {
    if (await argonVerify(row.codeHash, code)) {
      const used = await db
        .update(recoveryCode)
        .set({ usedAt: new Date() })
        .where(and(eq(recoveryCode.id, row.id), isNull(recoveryCode.usedAt)))
        .returning({ id: recoveryCode.id });
      return used.length ? row.userId : null;
    }
  }
  return null;
}

export async function remainingRecoveryCodes(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(recoveryCode)
    .where(and(eq(recoveryCode.userId, userId), isNull(recoveryCode.usedAt)));
  return row?.n ?? 0;
}

function firstFriendlyName(names: unknown): string | null {
  if (!names || typeof names !== "object") return null;
  const values = Object.values(names as Record<string, unknown>).filter((v): v is string => typeof v === "string");
  return values[0]?.slice(0, 60) ?? null;
}
