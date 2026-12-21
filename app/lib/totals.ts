// Invoice totals as EN 16931 expects: each line net amount is rounded on its own,
// then VAT is computed once per (category, rate) group on the sum of its lines.

import { lineNetCents, roundHalfAwayFromZero } from "./money";
import type { VatCategory } from "./vat-rules";

export interface LineInput {
  quantityMilli: number;
  unitPriceCents: number;
  discountCents: number;
  category: VatCategory;
  rate: number;
}

export interface VatGroup {
  category: VatCategory;
  rate: number;
  taxableCents: number;
  vatCents: number;
}

export interface Totals {
  lineNets: number[];
  groups: VatGroup[];
  subtotalCents: number;
  vatCents: number;
  totalCents: number;
}

export function computeTotals(lines: LineInput[]): Totals {
  const lineNets = lines.map((l) => lineNetCents(l.quantityMilli, l.unitPriceCents, l.discountCents));
  const byKey = new Map<string, VatGroup>();
  lines.forEach((l, i) => {
    const key = `${l.category}:${l.rate}`;
    const g = byKey.get(key) ?? { category: l.category, rate: l.rate, taxableCents: 0, vatCents: 0 };
    g.taxableCents += lineNets[i]!;
    byKey.set(key, g);
  });
  const groups = [...byKey.values()].map((g) => ({
    ...g,
    vatCents: roundHalfAwayFromZero((g.taxableCents * g.rate) / 100),
  }));
  const subtotalCents = lineNets.reduce((a, b) => a + b, 0);
  const vatCents = groups.reduce((a, g) => a + g.vatCents, 0);
  return { lineNets, groups, subtotalCents, vatCents, totalCents: subtotalCents + vatCents };
}
