// Decides how VAT applies to each invoice line, from her VAT regime and the client.
// The result is what Nisaba prints on the invoice and puts in the UBL file.
// This is a small, tested rules table, not tax advice: unsupported cases are
// refused with a clear reason instead of guessed.

import { isEuCountry } from "./identifiers";

export type VatRegime = "exempt_small" | "standard";
export type SupplyKind = "goods" | "services";
export type ClientType = "be_business" | "eu_business" | "non_eu_business" | "private";

/** UNCL5305 VAT category codes used by Peppol BIS Billing 3.0. */
export type VatCategory = "S" | "E" | "AE" | "O" | "Z";

export type LegalMention =
  | "small_enterprise_exemption"
  | "reverse_charge"
  | "outside_scope";

export interface ClientForVat {
  kind: "company" | "person";
  country: string;
  vatNumber: string | null;
}

export interface LineVatTreatment {
  category: VatCategory;
  /** The rate actually charged, in whole percent. */
  rate: number;
  mention: LegalMention | null;
}

export type VatDecision =
  | { ok: true; treatment: LineVatTreatment }
  | { ok: false; reason: "eu_goods_unsupported" | "non_eu_goods_unsupported" | "eu_business_needs_vat" };

export function clientType(client: ClientForVat): ClientType {
  if (client.kind === "person") return "private";
  if (client.country === "BE") return client.vatNumber ? "be_business" : "private";
  if (isEuCountry(client.country)) return "eu_business";
  return "non_eu_business";
}

export function decideLineVat(
  regime: VatRegime,
  client: ClientForVat,
  supply: SupplyKind,
  normalRate: number,
): VatDecision {
  const type = clientType(client);

  if (type === "eu_business") {
    if (!client.vatNumber) return { ok: false, reason: "eu_business_needs_vat" };
    if (supply === "goods") return { ok: false, reason: "eu_goods_unsupported" };
    // B2B service to another EU country: taxed where the client is (art. 44 and 196
    // of the VAT Directive). Applies under the small business exemption too.
    return { ok: true, treatment: { category: "AE", rate: 0, mention: "reverse_charge" } };
  }

  if (type === "non_eu_business") {
    if (supply === "goods") return { ok: false, reason: "non_eu_goods_unsupported" };
    return { ok: true, treatment: { category: "O", rate: 0, mention: "outside_scope" } };
  }

  // Belgian business or any private person (a private person abroad is still
  // taxed in Belgium for these supplies at her volumes).
  if (regime === "exempt_small") {
    return { ok: true, treatment: { category: "E", rate: 0, mention: "small_enterprise_exemption" } };
  }
  return { ok: true, treatment: { category: normalRate === 0 ? "Z" : "S", rate: normalRate, mention: null } };
}

/** Peppol needs a Belgian business with a VAT number; everyone else gets e-mail. */
export function preferredChannel(client: ClientForVat): "peppol" | "email" {
  return clientType(client) === "be_business" ? "peppol" : "email";
}
