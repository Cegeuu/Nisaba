// Small helpers for the JSON endpoints used by the passkey flows.
import { verifyCsrf, type AuthContext } from "./session.server";

export async function readJson(request: Request, maxBytes = 32_000): Promise<Record<string, unknown> | null> {
  if (request.method !== "POST") return null;
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > maxBytes) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function jsonError(status: number, error: string, headers?: HeadersInit) {
  return Response.json({ ok: false, error }, { status, headers });
}

export function checkCsrfHeader(request: Request, auth: AuthContext) {
  return verifyCsrf(auth.session.id, request.headers.get("X-CSRF-Token"));
}
