/** Only allows local paths, so a crafted ?next= can't send her to another site. */
export function safeRedirect(to: unknown, fallback = "/"): string {
  if (typeof to !== "string" || !to.startsWith("/") || to.startsWith("//") || to.startsWith("/\\")) return fallback;
  if (/[\r\n]/.test(to)) return fallback;
  return to;
}
