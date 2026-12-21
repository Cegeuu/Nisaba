// Belgian formatting: "€ 1.234,56" and "21 dec 2026".

const LOCALES = { nl: "nl-BE", en: "en-BE" } as const;
export type Lang = keyof typeof LOCALES;

export function formatMoney(cents: number, lang: Lang = "nl"): string {
  return new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function formatDate(isoDate: string | null | undefined, lang: Lang = "nl"): string {
  if (!isoDate) return "";
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  return new Intl.DateTimeFormat(LOCALES[lang], {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(d)
    .replace(".", "");
}

export function formatDateTime(date: Date | string, lang: Lang = "nl"): string {
  return new Intl.DateTimeFormat(LOCALES[lang], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Brussels",
  }).format(new Date(date));
}

export function formatQuantity(milli: number, lang: Lang = "nl"): string {
  return new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 3 }).format(milli / 1000);
}

/** For pre-filling inputs: cents to "1234,56". */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

export function milliToInput(milli: number): string {
  return String(milli / 1000).replace(".", ",");
}
