import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { lineNetCents, parseEuroToCents, parseQuantityToMilli, centsToDecimalString } from "~/lib/money";
import { formatStructuredRef, isValidStructuredRef, structuredRefCheck, structuredRefForInvoice } from "~/lib/structured-ref";
import { isValidEnterpriseNumber, normaliseEnterpriseNumber, normaliseIban, normalisePeppolId, normaliseVatNumber, defaultPeppolIdForVat } from "~/lib/identifiers";
import { clientType, decideLineVat, preferredChannel } from "~/lib/vat-rules";
import { computeTotals } from "~/lib/totals";
import { safeRedirect } from "~/lib/safe-redirect";
import { addDays, isIsoDate } from "~/lib/dates";
import { formatMoney, formatDate } from "~/lib/format";

describe("money", () => {
  it("parses Belgian and plain amounts", () => {
    expect(parseEuroToCents("1.234,56")).toBe(123456);
    expect(parseEuroToCents("1234.56")).toBe(123456);
    expect(parseEuroToCents("€ 12")).toBe(1200);
    expect(parseEuroToCents("0,5")).toBe(50);
    expect(parseEuroToCents("12,345")).toBeNull();
    expect(parseEuroToCents("abc")).toBeNull();
    expect(parseEuroToCents("")).toBeNull();
  });
  it("parses quantities", () => {
    expect(parseQuantityToMilli("2")).toBe(2000);
    expect(parseQuantityToMilli("1,5")).toBe(1500);
    expect(parseQuantityToMilli("0")).toBeNull();
    expect(parseQuantityToMilli("-1")).toBeNull();
  });
  it("rounds line amounts half up once", () => {
    expect(lineNetCents(1500, 333)).toBe(500); // 499.5 -> 500
    expect(lineNetCents(3000, 1250, 250)).toBe(3500);
    expect(centsToDecimalString(-5)).toBe("-0.05");
  });
  it("formats in Belgian style", () => {
    expect(formatMoney(123456, "nl").replace(/\s/g, " ")).toBe("€ 1.234,56");
    expect(formatDate("2026-12-21", "nl")).toBe("21 dec 2026");
  });
});

describe("structured payment reference", () => {
  it("uses modulo 97 with 97 for zero", () => {
    expect(structuredRefCheck("0000000097")).toBe("97");
    expect(structuredRefCheck("1234567890")).toBe(String(1234567890 % 97).padStart(2, "0"));
  });
  it("builds valid references for invoices", () => {
    const ref = structuredRefForInvoice(2027, 42);
    expect(ref).toHaveLength(12);
    expect(isValidStructuredRef(ref)).toBe(true);
    expect(formatStructuredRef(ref)).toMatch(/^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/);
  });
  it("is always valid (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2000, max: 2999 }), fc.integer({ min: 1, max: 99999 }), (y, n) => isValidStructuredRef(structuredRefForInvoice(y, n))),
    );
  });
});

describe("identifiers", () => {
  it("validates Belgian enterprise numbers", () => {
    expect(isValidEnterpriseNumber("0403170701")).toBe(true);
    expect(isValidEnterpriseNumber("0403170702")).toBe(false);
    expect(normaliseEnterpriseNumber("BE 0403.170.701")).toBe("0403170701");
    expect(normaliseEnterpriseNumber("403170701")).toBe("0403170701");
  });
  it("normalises VAT numbers", () => {
    expect(normaliseVatNumber("0403.170.701", "BE")).toBe("BE0403170701");
    expect(normaliseVatNumber("BE0403170702", "BE")).toBeNull();
    expect(normaliseVatNumber("NL123456789B01", "NL")).toBe("NL123456789B01");
    expect(normaliseVatNumber("123456789", "GR")).toBe("EL123456789");
  });
  it("checks IBANs", () => {
    expect(normaliseIban("BE68 5390 0754 7034")).toBe("BE68539007547034");
    expect(normaliseIban("BE68 5390 0754 7035")).toBeNull();
  });
  it("handles Peppol ids", () => {
    expect(normalisePeppolId("iso6523-actorid-upis::0208:0403170701")).toBe("0208:0403170701");
    expect(normalisePeppolId("nope")).toBeNull();
    expect(defaultPeppolIdForVat("BE0403170701")).toBe("0208:0403170701");
  });
});

describe("VAT rules", () => {
  const be = { kind: "company" as const, country: "BE", vatNumber: "BE0403170701" };
  const nl = { kind: "company" as const, country: "NL", vatNumber: "NL123456789B01" };
  const us = { kind: "company" as const, country: "US", vatNumber: null };
  const person = { kind: "person" as const, country: "BE", vatNumber: null };

  it("classifies clients", () => {
    expect(clientType(be)).toBe("be_business");
    expect(clientType(nl)).toBe("eu_business");
    expect(clientType(us)).toBe("non_eu_business");
    expect(clientType(person)).toBe("private");
    expect(clientType({ ...be, vatNumber: null })).toBe("private");
  });
  it("applies the small business exemption to Belgian clients", () => {
    const d = decideLineVat("exempt_small", be, "services", 21);
    expect(d).toEqual({ ok: true, treatment: { category: "E", rate: 0, mention: "small_enterprise_exemption" } });
    expect(decideLineVat("exempt_small", person, "goods", 6)).toMatchObject({ ok: true, treatment: { category: "E" } });
  });
  it("uses reverse charge for EU business services", () => {
    expect(decideLineVat("exempt_small", nl, "services", 21)).toMatchObject({ ok: true, treatment: { category: "AE", rate: 0 } });
    expect(decideLineVat("exempt_small", nl, "goods", 6)).toEqual({ ok: false, reason: "eu_goods_unsupported" });
  });
  it("charges the normal rate under the standard regime", () => {
    expect(decideLineVat("standard", be, "goods", 6)).toMatchObject({ ok: true, treatment: { category: "S", rate: 6 } });
    expect(decideLineVat("standard", us, "services", 21)).toMatchObject({ ok: true, treatment: { category: "O", rate: 0 } });
  });
  it("picks Peppol only for Belgian businesses", () => {
    expect(preferredChannel(be)).toBe("peppol");
    expect(preferredChannel(nl)).toBe("email");
    expect(preferredChannel(person)).toBe("email");
  });
});

describe("totals", () => {
  it("computes VAT per rate group", () => {
    const t = computeTotals([
      { quantityMilli: 1000, unitPriceCents: 1999, discountCents: 0, category: "S", rate: 6 },
      { quantityMilli: 3000, unitPriceCents: 1999, discountCents: 0, category: "S", rate: 6 },
      { quantityMilli: 1000, unitPriceCents: 50000, discountCents: 0, category: "S", rate: 21 },
    ]);
    expect(t.subtotalCents).toBe(57996);
    expect(t.groups.find((g) => g.rate === 6)?.vatCents).toBe(480); // 7996 * 6% = 479.76
    expect(t.groups.find((g) => g.rate === 21)?.vatCents).toBe(10500);
    expect(t.totalCents).toBe(57996 + 480 + 10500);
  });
  it("total always equals the sum of line nets plus group VAT (property)", () => {
    const line = fc.record({
      quantityMilli: fc.integer({ min: 1, max: 1_000_000 }),
      unitPriceCents: fc.integer({ min: 0, max: 10_000_000 }),
      discountCents: fc.constant(0),
      category: fc.constantFrom("S" as const, "E" as const),
      rate: fc.constantFrom(0, 6, 21),
    });
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 20 }), (lines) => {
        const t = computeTotals(lines);
        const sumNets = t.lineNets.reduce((a, b) => a + b, 0);
        const sumVat = t.groups.reduce((a, g) => a + g.vatCents, 0);
        return t.subtotalCents === sumNets && t.totalCents === sumNets + sumVat && t.groups.reduce((a, g) => a + g.taxableCents, 0) === sumNets;
      }),
    );
  });
});

describe("misc", () => {
  it("only redirects to local paths", () => {
    expect(safeRedirect("/invoices")).toBe("/invoices");
    expect(safeRedirect("//evil.example")).toBe("/");
    expect(safeRedirect("https://evil.example")).toBe("/");
    expect(safeRedirect("/\\evil")).toBe("/");
  });
  it("handles dates", () => {
    expect(addDays("2026-12-21", 30)).toBe("2027-01-20");
    expect(isIsoDate("2026-02-30")).toBe(false);
  });
});
