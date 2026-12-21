#!/usr/bin/env node
// Applies SQL files from db/migrations in order, once each.
// Runs with the migration role (DATABASE_URL_MIGRATE or its _FILE variant),
// never with the app's own database role.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import postgres from "postgres";
import { readSecret } from "./secret.mjs";

const url = await readSecret("DATABASE_URL_MIGRATE");
if (!url) {
  console.error("DATABASE_URL_MIGRATE (or DATABASE_URL_MIGRATE_FILE) is not set.");
  process.exit(1);
}

const dir = fileURLToPath(new URL("../db/migrations/", import.meta.url));
const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  await sql`create table if not exists schema_migration (
    name text primary key,
    applied_at timestamptz not null default now()
  )`;
  const applied = new Set((await sql`select name from schema_migration`).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const body = await readFile(path.join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migration (name) values (${file})`;
    });
    console.log(`applied ${file}`);
  }
  console.log("database is up to date");
} finally {
  await sql.end();
}
