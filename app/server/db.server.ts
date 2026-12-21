import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";
import { env } from "./env.server";

type Db = ReturnType<typeof drizzle<typeof schema>>;

declare global {
  // Survives dev-server reloads so we don't open a new pool on every change.
  var __nisabaDb: { db: Db; sql: postgres.Sql } | undefined;
}

function connect() {
  const sql = postgres(env().databaseUrl, {
    max: 10,
    idle_timeout: 30,
    onnotice: () => {},
    // Dates stay as "YYYY-MM-DD" strings; no timezone surprises.
    types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } },
  });
  return { sql, db: drizzle(sql, { schema }) };
}

export function getDb() {
  globalThis.__nisabaDb ??= connect();
  return globalThis.__nisabaDb;
}

export const db = new Proxy({} as Db, {
  get(_t, prop) {
    return Reflect.get(getDb().db, prop);
  },
});

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;
