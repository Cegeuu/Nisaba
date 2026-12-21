// Outgoing e-mail through an EU transactional mail provider over SMTP (TLS).
// Without SMTP settings, mails are not sent and the caller gets a clear result.
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env.server";
import { db } from "./db.server";
import { appUser } from "./schema";

let transporter: Transporter | null | undefined;

function getTransport(): Transporter | null {
  if (transporter !== undefined) return transporter;
  const smtp = env().smtp;
  transporter = smtp ? nodemailer.createTransport(smtp.url) : null;
  return transporter;
}

export interface MailInput {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export type MailResult = { ok: true; messageId: string } | { ok: false; error: string };

export async function sendMail(input: MailInput): Promise<MailResult> {
  const t = getTransport();
  if (!t) return { ok: false, error: "mail_not_configured" };
  try {
    const info = await t.sendMail({ from: env().smtp!.from, ...input });
    return { ok: true, messageId: String(info.messageId ?? "") };
  } catch (e) {
    // Never log message bodies or attachments; the error message is enough.
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 300) : "send_failed" };
  }
}

/** Security alerts go to the owner. Failures are logged, never thrown. */
export async function sendSecurityAlert(subject: string, text: string) {
  const [owner] = await db.select({ email: appUser.email }).from(appUser).limit(1);
  if (!owner) return;
  const result = await sendMail({ to: owner.email, subject: `Nisaba: ${subject}`, text });
  if (!result.ok) console.warn(`[nisaba] security alert not sent: ${result.error}`);
}

export function _setTransportForTests(t: Transporter | null) {
  transporter = t;
}
