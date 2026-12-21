// Money is always an integer number of euro cents. Quantities are integer
// thousandths ("milli") so 1.5 hours is 1500. No floating point touches a total.

/** Parses "1.234,56", "1234.56", "1234,5" or "12" into cents. Returns null if invalid. */
export function parseEuroToCents(input: string): number | null {
  const s = input.trim().replace(/[€\s]/g, "");
  if (!s) return null;
  // Belgian style uses "." for thousands and "," for decimals; accept both styles.
  let normalised: string;
  if (s.includes(",")) {
    normalised = s.replace(/\./g, "").replace(",", ".");
  } else {
    normalised = s;
  }
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalised)) return null;
  const negative = normalised.startsWith("-");
  const [whole, frac = ""] = normalised.replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** Parses "2", "1,5" or "0.25" into thousandths. Returns null if invalid or not positive. */
export function parseQuantityToMilli(input: string): number | null {
  const s = input.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
  if (!Number.isSafeInteger(milli) || milli <= 0) return null;
  return milli;
}

/** Rounds half away from zero, as invoices expect. */
export function roundHalfAwayFromZero(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

/** Net amount of one line in cents: quantity × unit price − discount, rounded once. */
export function lineNetCents(quantityMilli: number, unitPriceCents: number, discountCents = 0): number {
  // Use BigInt for the product so large quantities never lose precision.
  const product = BigInt(quantityMilli) * BigInt(unitPriceCents);
  const gross = Number((product * 2n + 1000n) / 2000n); // round half up for positive values
  return gross - discountCents;
}

export function centsToDecimalString(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return negative ? `-${s}` : s;
}

export function milliToDecimalString(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = milli % 1000;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
}
