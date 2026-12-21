// Pure stock helpers, safe for both server and browser code.
import { roundHalfAwayFromZero } from "./money";

/** "30" or "27,5" (percent) to basis points. */
export function parsePercentToBp(input: string): number | null {
  const s = input.trim().replace("%", "").replace(",", ".").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  const bp = Number(w) * 100 + Number(f.padEnd(2, "0"));
  return bp <= 10000 ? bp : null;
}

export function bpToPercentString(bp: number, lang: "nl" | "en" = "nl"): string {
  const s = (bp / 100).toFixed(2).replace(/\.?0+$/, "");
  return lang === "nl" ? s.replace(".", ",") : s;
}

/** Whole copies only: "12" → 12. */
export function parseCopies(input: string | undefined | null): number | null {
  const s = (input ?? "").trim();
  if (!s) return 0;
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n <= 100000 ? n : null;
}

/** Price per copy the store pays: retail minus its commission. */
export function storeUnitPrice(retailCents: number, commissionBp: number): number {
  return roundHalfAwayFromZero((retailCents * (10000 - commissionBp)) / 10000);
}
