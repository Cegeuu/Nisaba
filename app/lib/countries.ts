import { EU_COUNTRIES } from "./identifiers";

// EU first (Belgium on top), then common non-EU countries for brand deals.
export const COUNTRIES = [
  "BE",
  ...EU_COUNTRIES.filter((c) => c !== "BE"),
  "GB", "CH", "NO", "US", "CA", "AU",
] as const;
