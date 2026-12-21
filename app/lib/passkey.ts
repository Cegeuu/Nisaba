// Browser side of the passkey flows. Talks to /auth/options and /auth/verify.
import { startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";

type Purpose = "login" | "reauth" | "setup" | "add-passkey";

export type PasskeyResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: "cancelled" | "unsupported" | "failed" | "rate_limited" | "expired" | "reauth_required" };

async function post(url: string, body: unknown, csrf?: string | null) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": csrf } : {}) },
    body: JSON.stringify(body),
  });
  if (res.status === 429) throw new Error("rate_limited");
  if (res.status === 410) throw new Error("expired");
  if (res.status === 403) throw new Error("reauth_required");
  if (!res.ok) throw new Error("failed");
  return res.json();
}

function mapError(e: unknown): { ok: false; error: "cancelled" | "unsupported" | "failed" | "rate_limited" | "expired" | "reauth_required" } {
  if (e instanceof WebAuthnError) {
    if (e.code === "ERROR_CEREMONY_ABORTED" || e.name === "NotAllowedError") return { ok: false, error: "cancelled" };
  }
  if (e instanceof Error) {
    if (e.name === "NotAllowedError" || e.name === "AbortError") return { ok: false, error: "cancelled" };
    if (e.message === "rate_limited" || e.message === "expired" || e.message === "reauth_required") return { ok: false, error: e.message };
  }
  return { ok: false, error: "failed" };
}

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

export async function authenticate<T extends Record<string, unknown>>(
  purpose: "login" | "reauth",
  extra: Record<string, unknown> = {},
  csrf?: string | null,
): Promise<PasskeyResult<T>> {
  if (!passkeysSupported()) return { ok: false, error: "unsupported" };
  try {
    const optionsJSON = await post("/auth/options", { purpose }, csrf);
    const response = await startAuthentication({ optionsJSON });
    return await post("/auth/verify", { purpose, response, ...extra }, csrf);
  } catch (e) {
    return mapError(e);
  }
}

export async function register<T extends Record<string, unknown>>(
  purpose: Extract<Purpose, "setup" | "add-passkey">,
  extra: Record<string, unknown> = {},
  csrf?: string | null,
): Promise<PasskeyResult<T>> {
  if (!passkeysSupported()) return { ok: false, error: "unsupported" };
  try {
    const optionsJSON = await post("/auth/options", { purpose, ...extra }, csrf);
    const response = await startRegistration({ optionsJSON });
    return await post("/auth/verify", { purpose, response, ...extra }, csrf);
  } catch (e) {
    return mapError(e);
  }
}
