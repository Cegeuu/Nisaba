# Peppol sending

Since 1 January 2026 Belgian businesses must send structured e-invoices over Peppol to other Belgian businesses. Invoices to private persons are not affected.

## Today: manual

`PEPPOL_PROVIDER=manual` (the default). For a business client Nisaba builds the Peppol BIS Billing 3.0 UBL file with the PDF embedded and stores it with the invoice. When she presses "Send", Nisaba e-mails the PDF to Accountable (if the Accountable address is set under Settings) and she presses "Send via Peppol" there. Accountable is already connected to Peppol. The UBL file can also be downloaded from the invoice.

## Later: a send-only access point

The code talks to providers through one small interface in `app/server/peppol.server.ts`:

```ts
interface PeppolProvider {
  readonly name: string;
  readonly sendsDirectly: boolean;
  send(input: PeppolSendInput): Promise<
    { status: "sent"; messageId: string } | { status: "manual" } | { status: "failed"; error: string }
  >;
}
```

Adding a provider means implementing `send` with its API, registering it with `registerPeppolProvider`, adding its host to the outbound allowlist in `app/server/outbound.server.ts` and to `deploy/egress-acl.yaml`, and putting its API key in a secret file. Nothing else changes: numbering, the UBL file and the audit log stay the same.

What to look for when choosing one: an EU company with EU hosting, send-only pricing for low volumes, a plain REST API that accepts our own UBL, and delivery receipts (a `status` check can be added to the interface then). Before going live, validate a few generated files with the provider's or OpenPeppol's validator; the UBL builder has not been checked against the official schematron yet.

## Receiving

Not in scope. Incoming Peppol invoices keep arriving in Accountable.
