// Reads a setting from NAME_FILE (a mounted secret file) or, failing that, from NAME.
import { readFile } from "node:fs/promises";

export async function readSecret(name) {
  const file = process.env[`${name}_FILE`];
  if (file) return (await readFile(file, "utf8")).trim();
  return process.env[name]?.trim() || undefined;
}
