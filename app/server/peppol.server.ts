// Peppol sending goes through a send-only Access Point. Which provider to use is
// still an open choice (see docs/peppol.md), so providers plug in behind this
// interface. Until one is configured, the "manual" provider is used: Nisaba
// e-mails the PDF to Accountable and she presses "Send via Peppol" there.
export interface PeppolSendInput {
  documentNumber: string;
  senderId: string; // "0208:0123456749"
  receiverId: string;
  ubl: string;
  docType: "invoice" | "credit_note";
}

export type PeppolSendResult =
  | { status: "sent"; messageId: string }
  | { status: "manual" }
  | { status: "failed"; error: string };

export interface PeppolProvider {
  readonly name: string;
  readonly sendsDirectly: boolean;
  send(input: PeppolSendInput): Promise<PeppolSendResult>;
}

const manualProvider: PeppolProvider = {
  name: "manual",
  sendsDirectly: false,
  async send() {
    return { status: "manual" };
  },
};

const providers = new Map<string, PeppolProvider>([["manual", manualProvider]]);

export function registerPeppolProvider(p: PeppolProvider) {
  providers.set(p.name, p);
}

export function getPeppolProvider(name: string): PeppolProvider {
  return providers.get(name) ?? manualProvider;
}
