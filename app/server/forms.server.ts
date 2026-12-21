import type { ZodError } from "zod";

/** Flattens zod issues to { field: errorKey } for the form components. */
export function fieldErrors(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    if (out[key]) continue;
    out[key] = /^[a-z_]+$/.test(issue.message) ? issue.message : issue.code === "too_small" ? "required" : "invalid";
  }
  return out;
}

export function formObject(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string" && !k.startsWith("_")) out[k] = v;
  return out;
}
