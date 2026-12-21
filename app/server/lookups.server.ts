// VIES (EU VAT number check) and Peppol directory lookups.
import { outboundFetch } from "./outbound.server";

export type ViesResult =
  | { status: "valid"; name: string | null }
  | { status: "invalid" }
  | { status: "unavailable" };

export async function checkVat(vatNumber: string): Promise<ViesResult> {
  const cc = vatNumber.slice(0, 2);
  const num = vatNumber.slice(2);
  if (!/^[A-Z]{2}$/.test(cc) || !/^[0-9A-Z]{2,13}$/.test(num)) return { status: "invalid" };
  try {
    const res = await outboundFetch(
      `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${cc}/vat/${encodeURIComponent(num)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok) return { status: "unavailable" };
    const body = (await res.json()) as { isValid?: boolean; valid?: boolean; name?: string };
    const valid = body.isValid ?? body.valid;
    if (valid === true) {
      const name = typeof body.name === "string" && body.name !== "---" ? body.name.slice(0, 200) : null;
      return { status: "valid", name };
    }
    if (valid === false) return { status: "invalid" };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export type PeppolLookup = { status: "found" } | { status: "not_found" } | { status: "unavailable" };

export async function lookupPeppol(participantId: string): Promise<PeppolLookup> {
  if (!/^\d{4}:[0-9A-Za-z.-]{1,50}$/.test(participantId)) return { status: "not_found" };
  try {
    const res = await outboundFetch(
      `https://directory.peppol.eu/search/1.0/json?participant=${encodeURIComponent(`iso6523-actorid-upis::${participantId}`)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok) return { status: "unavailable" };
    const body = (await res.json()) as Record<string, unknown>;
    const count = Number(body["total-result-count"] ?? 0);
    return count > 0 ? { status: "found" } : { status: "not_found" };
  } catch {
    return { status: "unavailable" };
  }
}
