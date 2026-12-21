// The only way Nisaba calls other servers. Hosts are allowlisted here (and again
// by the egress proxy on the server), every call has a timeout, and no URL ever
// comes from user input.
const ALLOWED_HOSTS = new Set([
  "ec.europa.eu", // VIES VAT number check
  "directory.peppol.eu", // Peppol directory lookup
]);

export function allowOutboundHost(host: string) {
  ALLOWED_HOSTS.add(host);
}

export async function outboundFetch(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ALLOWED_HOSTS.has(u.hostname)) {
    throw new Error(`outbound host not allowed: ${u.hostname}`);
  }
  return fetch(u, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
}
