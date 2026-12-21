#!/usr/bin/env node
// Prints a single-use link, valid for 30 minutes, that creates the owner account.
// Only works while no account exists. Uses the migration role, because the
// running app is not allowed to create setup links. Run on the server:
//   podman compose run --rm migrate node scripts/setup-link.mjs
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import { readSecret } from "./secret.mjs";

const url = await readSecret("DATABASE_URL_MIGRATE");
const origin = process.env.APP_ORIGIN;
if (!url || !origin) {
  console.error("DATABASE_URL_MIGRATE and APP_ORIGIN must be set.");
  process.exit(1);
}

const sql = postgres(url, { max: 1 });
try {
  const [{ count }] = await sql`select count(*)::int as count from app_user`;
  if (count > 0) {
    console.error("An owner account already exists. Setup links can no longer be created.");
    process.exit(1);
  }
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest();
  await sql`update setup_token set used_at = now() where used_at is null`;
  await sql`insert into setup_token (token_hash, expires_at) values (${hash}, now() + interval '30 minutes')`;
  console.log(`\nOpen this link within 30 minutes to create the account:\n\n  ${origin}/setup/${token}\n`);
} finally {
  await sql.end();
}
