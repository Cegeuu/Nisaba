// Sends an issued document the right way and logs every attempt.
import { and, eq } from "drizzle-orm";
import { delivery } from "./schema";
import { db } from "./db.server";
import { audit } from "./audit.server";
import { env } from "./env.server";
import { getBusiness } from "./business.server";
import { getDocument, readFile } from "./invoices.server";
import { getPeppolProvider } from "./peppol.server";
import { sendMail } from "./mail.server";
import { preferredChannel } from "~/lib/vat-rules";
import { formatStructuredRef } from "~/lib/structured-ref";
import { docText } from "~/i18n/doc-text";

export type SendChannel = "peppol" | "email";

export interface SendOptions {
  channel: SendChannel;
  /** E-mail address for the e-mail channel. */
  to?: string | null;
  /** Her own message for the e-mail channel; defaults to the standard text. */
  message?: string | null;
}

export type SendOutcome =
  | { ok: true; channel: SendChannel | "manual"; accountableCopy: "sent" | "failed" | "off" | "already" }
  | { ok: false; error: "not_found" | "not_issued" | "no_email" | "mail_not_configured" | "send_failed" | "no_peppol_id"; detail?: string };

export function defaultChannel(c: { kind: "company" | "person"; country: string; vatNumber: string | null }): SendChannel {
  return preferredChannel(c);
}

async function logDelivery(values: typeof delivery.$inferInsert) {
  await db.insert(delivery).values(values);
}

export async function sendDocument(id: string, opts: SendOptions, ip: string | null): Promise<SendOutcome> {
  const detail = await getDocument(id);
  if (!detail) return { ok: false, error: "not_found" };
  const { doc } = detail;
  if (doc.status === "draft" || !doc.number || !doc.clientSnapshot || !doc.sellerSnapshot) {
    return { ok: false, error: "not_issued" };
  }
  const pdf = await readFile(id, "pdf");
  const ubl = await readFile(id, "ubl");
  if (!pdf || !ubl) return { ok: false, error: "not_issued" };
  const business = await getBusiness();
  const t = docText(doc.language);
  const filename = `${doc.docType === "credit_note" ? "creditnota" : "factuur"}-${doc.number}.pdf`;
  let usedChannel: SendChannel | "manual" = opts.channel;

  if (opts.channel === "peppol") {
    const receiverId = doc.clientSnapshot.peppolId;
    if (!receiverId) return { ok: false, error: "no_peppol_id" };
    const provider = getPeppolProvider(env().peppolProvider);
    const result = await provider.send({
      documentNumber: doc.number,
      senderId: doc.sellerSnapshot.peppolId!,
      receiverId,
      ubl: ubl.toString("utf8"),
      docType: doc.docType,
    });
    if (result.status === "failed") {
      await logDelivery({ documentId: id, channel: "peppol", recipient: receiverId, status: "failed", error: result.error.slice(0, 500) });
      await audit(db, { action: "document.send_failed", entity: "document", entityId: id, ip, summary: { channel: "peppol" } });
      return { ok: false, error: "send_failed", detail: result.error };
    }
    if (result.status === "manual") {
      usedChannel = "manual";
      await logDelivery({ documentId: id, channel: "manual", recipient: receiverId, status: "manual" });
    } else {
      await logDelivery({ documentId: id, channel: "peppol", recipient: receiverId, status: "sent", providerMessageId: result.messageId });
    }
  } else {
    const to = opts.to?.trim() || doc.clientSnapshot.email;
    if (!to) return { ok: false, error: "no_email" };
    const sellerName = doc.sellerSnapshot.tradeName || doc.sellerSnapshot.name;
    const text =
      opts.message?.trim() ||
      t.emailBody(doc.docType, {
        number: doc.number,
        total: doc.totalCents,
        dueDate: doc.docType === "invoice" ? doc.dueDate : null,
        ref: doc.structuredRef ? formatStructuredRef(doc.structuredRef) : null,
        seller: sellerName,
      });
    const result = await sendMail({
      to,
      replyTo: doc.sellerSnapshot.email ?? undefined,
      subject: t.emailSubject(doc.docType, doc.number, sellerName),
      text,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
    if (!result.ok) {
      await logDelivery({ documentId: id, channel: "email", recipient: to, status: "failed", error: result.error });
      return { ok: false, error: result.error === "mail_not_configured" ? "mail_not_configured" : "send_failed", detail: result.error };
    }
    await logDelivery({ documentId: id, channel: "email", recipient: to, status: "sent", providerMessageId: result.messageId });
  }

  await audit(db, { action: "document.sent", entity: "document", entityId: id, ip, summary: { channel: usedChannel } });

  // Copy for her bookkeeping in Accountable, once per document.
  let accountableCopy: "sent" | "failed" | "off" | "already" = "off";
  if (business?.accountableCopyEnabled) {
    const previous = await db
      .select({ id: delivery.id })
      .from(delivery)
      .where(and(eq(delivery.documentId, id), eq(delivery.channel, "accountable_copy"), eq(delivery.status, "sent")));
    if (previous.length) {
      accountableCopy = "already";
    } else {
      accountableCopy = await sendAccountableCopy(id, business.accountableAddress, business.email, filename, pdf, t.emailSubject(doc.docType, doc.number, doc.sellerSnapshot.name));
    }
  }
  return { ok: true, channel: usedChannel, accountableCopy };
}

async function sendAccountableCopy(id: string, to: string, from: string, filename: string, pdf: Buffer, subject: string) {
  const result = await sendMail({
    to,
    replyTo: from,
    subject,
    text: subject,
    attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
  });
  await logDelivery({
    documentId: id,
    channel: "accountable_copy",
    recipient: to,
    status: result.ok ? "sent" : "failed",
    providerMessageId: result.ok ? result.messageId : null,
    error: result.ok ? null : result.error,
  });
  return result.ok ? ("sent" as const) : ("failed" as const);
}
