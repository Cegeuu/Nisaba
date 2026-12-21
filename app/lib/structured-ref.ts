// Belgian structured payment reference ("gestructureerde mededeling"):
// 10 digits followed by 2 check digits (the 10-digit number modulo 97, with 0 written as 97).
// Shown as +++123/4567/89012+++.

export function structuredRefCheck(base10: string): string {
  if (!/^\d{10}$/.test(base10)) throw new Error("base must be 10 digits");
  const mod = Number(BigInt(base10) % 97n);
  return String(mod === 0 ? 97 : mod).padStart(2, "0");
}

/** Builds the 12-digit reference for an invoice number such as "2027-0042". */
export function structuredRefForInvoice(year: number, sequence: number, docTypeDigit = 1): string {
  // year (4) + type (1) + sequence (5) = 10 digits; keeps references unique per document.
  if (sequence < 1 || sequence > 99999) throw new Error("sequence out of range");
  const base = `${year}${docTypeDigit}${String(sequence).padStart(5, "0")}`;
  return base + structuredRefCheck(base);
}

export function isValidStructuredRef(ref12: string): boolean {
  const digits = ref12.replace(/\D/g, "");
  if (digits.length !== 12) return false;
  return structuredRefCheck(digits.slice(0, 10)) === digits.slice(10);
}

export function formatStructuredRef(ref12: string): string {
  return `+++${ref12.slice(0, 3)}/${ref12.slice(3, 7)}/${ref12.slice(7, 12)}+++`;
}
