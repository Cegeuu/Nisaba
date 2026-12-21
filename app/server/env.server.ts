// Configuration. Secrets are read from files (NAME_FILE, mounted as container
// secrets) and only fall back to plain environment variables for local development.
import { readFileSync } from "node:fs";

function read(name: string): string | undefined {
  const file = process.env[`${name}_FILE`];
  if (file) return readFileSync(file, "utf8").trim();
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function required(name: string): string {
  const v = read(name);
  if (!v) throw new Error(`Missing required setting ${name} (or ${name}_FILE)`);
  return v;
}

export interface Env {
  isProduction: boolean;
  appOrigin: string;
  rpId: string;
  databaseUrl: string;
  masterKey: Buffer;
  smtp: { url: string; from: string } | null;
  peppolProvider: string;
}

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const isProduction = process.env.NODE_ENV === "production";
  const appOrigin = required("APP_ORIGIN").replace(/\/$/, "");
  const url = new URL(appOrigin);
  // Plain http is only accepted for localhost (local testing of a production build).
  if (isProduction && url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("APP_ORIGIN must use https in production");
  }

  const masterKey = Buffer.from(required("MASTER_KEY"), "base64");
  if (masterKey.length !== 32) throw new Error("MASTER_KEY must be 32 bytes, base64 encoded");

  const smtpUrl = read("SMTP_URL");
  const smtpFrom = read("SMTP_FROM");
  cached = {
    isProduction,
    appOrigin,
    // The passkey is bound to this exact host (nisaba.anneliesweyts.be), not the parent domain.
    rpId: url.hostname,
    databaseUrl: required("DATABASE_URL"),
    masterKey,
    smtp: smtpUrl && smtpFrom ? { url: smtpUrl, from: smtpFrom } : null,
    peppolProvider: read("PEPPOL_PROVIDER") ?? "manual",
  };
  return cached;
}

/** For tests only. */
export function resetEnvCache() {
  cached = undefined;
}
