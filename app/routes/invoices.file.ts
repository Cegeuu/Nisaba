// Downloads the stored PDF or UBL of an issued document.
import type { Route } from "./+types/invoices.file";
import { requireAuth } from "~/server/session.server";
import { getDocument, readFile } from "~/server/invoices.server";

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAuth(request);
  const kind = params.kind === "pdf" ? "pdf" : params.kind === "ubl" ? "ubl" : null;
  if (!kind) throw new Response("Not found", { status: 404 });
  const detail = await getDocument(params.id);
  if (!detail || !detail.doc.number) throw new Response("Not found", { status: 404 });
  const content = await readFile(detail.doc.id, kind);
  if (!content) throw new Response("Not found", { status: 404 });
  const prefix = detail.doc.docType === "credit_note" ? "creditnota" : "factuur";
  const filename = `${prefix}-${detail.doc.number}.${kind === "pdf" ? "pdf" : "xml"}`;
  return new Response(new Uint8Array(content), {
    headers: {
      "Content-Type": kind === "pdf" ? "application/pdf" : "application/xml; charset=utf-8",
      // Always download, never render inline: no chance for active content in our origin.
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
