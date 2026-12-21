// Validation for Belgian enterprise numbers, EU VAT numbers, IBANs and Peppol ids.

/** Normalises "BE 0123.456.749" or "0123456749" to the 10-digit enterprise number. */
export function normaliseEnterpriseNumber(input: string): string | null {
  let digits = input.toUpperCase().replace(/^BE/, "").replace(/[\s.-]/g, "");
  if (/^\d{9}$/.test(digits)) digits = `0${digits}`;
  if (!/^[01]\d{9}$/.test(digits)) return null;
  return isValidEnterpriseNumber(digits) ? digits : null;
}

/** Belgian enterprise (KBO/BCE) number: the last two digits are 97 − (first 8 mod 97). */
export function isValidEnterpriseNumber(digits10: string): boolean {
  if (!/^[01]\d{9}$/.test(digits10)) return false;
  const base = Number(digits10.slice(0, 8));
  const check = Number(digits10.slice(8));
  return 97 - (base % 97) === check;
}

export function formatEnterpriseNumber(digits10: string): string {
  return `${digits10.slice(0, 4)}.${digits10.slice(4, 7)}.${digits10.slice(7)}`;
}

export const EU_COUNTRIES = [
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE",
  "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK",
] as const;

export function isEuCountry(country: string): boolean {
  return (EU_COUNTRIES as readonly string[]).includes(country);
}

/** VIES uses EL for Greece in VAT numbers. */
export function vatPrefixForCountry(country: string): string {
  return country === "GR" ? "EL" : country;
}

/**
 * Normalises a VAT number to "BE0123456749" form. For Belgium the enterprise
 * number check digits are verified too; other countries get a format check only
 * (the VIES lookup does the real check).
 */
export function normaliseVatNumber(input: string, country: string): string | null {
  const prefix = vatPrefixForCountry(country);
  let s = input.toUpperCase().replace(/[\s.-]/g, "");
  if (!s) return null;
  if (!s.startsWith(prefix)) s = prefix + s;
  if (prefix === "BE") {
    const ent = normaliseEnterpriseNumber(s.slice(2));
    return ent ? `BE${ent}` : null;
  }
  if (!/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(s)) return null;
  return s;
}

/** IBAN check (ISO 13616 mod 97). Returns the compact upper-case IBAN or null. */
export function normaliseIban(input: string): string | null {
  const s = input.toUpperCase().replace(/\s/g, "");
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return null;
  if (s.startsWith("BE") && s.length !== 16) return null;
  const rearranged = s.slice(4) + s.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const ch of numeric) remainder = (remainder * 10 + Number(ch)) % 97;
  return remainder === 1 ? s : null;
}

export function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, "$1 ").trim();
}

/** Masks all but the last 4 characters, for logs and lists. */
export function maskIban(iban: string): string {
  return `${iban.slice(0, 2)}•• •••• •••• ${iban.slice(-4)}`;
}

/** Peppol participant id as "scheme:value", e.g. "0208:0123456749". */
export function normalisePeppolId(input: string): string | null {
  const s = input.trim().replace(/^iso6523-actorid-upis::/i, "");
  const m = /^(\d{4}):([0-9A-Za-z.-]{1,50})$/.exec(s);
  return m ? `${m[1]}:${m[2]!.toLowerCase()}` : null;
}

/** Belgian companies are reachable on Peppol under scheme 0208 with their enterprise number. */
export function defaultPeppolIdForVat(vatNumber: string): string | null {
  if (vatNumber.startsWith("BE") && vatNumber.length === 12) return `0208:${vatNumber.slice(2)}`;
  return null;
}

/** "BE0403170701" -> "BE 0403.170.701"; other countries unchanged. */
export function formatVatNumber(vat: string): string {
  return vat.startsWith("BE") && vat.length === 12 ? `BE ${formatEnterpriseNumber(vat.slice(2))}` : vat;
}

/** Normalises "978-94-643-1395-6" to 13 digits if the ISBN-13 check digit is right. */
export function normaliseIsbn13(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (!/^97[89]\d{10}$/.test(digits)) return null;
  const sum = [...digits.slice(0, 12)].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(digits[12]) ? digits : null;
}

export function formatIsbn13(digits: string): string {
  return /^\d{13}$/.test(digits) ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits;
}
