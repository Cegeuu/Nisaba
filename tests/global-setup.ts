// Resets the test database and applies all migrations as the migration role.
import { execFileSync } from "node:child_process";
import postgres from "postgres";

export default async function setup() {
  const ownerUrl = process.env.TEST_DATABASE_URL_MIGRATE ?? "postgres://nisaba_owner:owner-dev@localhost:5432/nisaba_test";
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await sql.end();
  execFileSync("node", ["scripts/migrate.mjs"], { env: { ...process.env, DATABASE_URL_MIGRATE: ownerUrl }, stdio: "pipe" });
}
