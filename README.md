# Nisaba

Private backoffice for Annelies Weyts: Belgian invoicing and stock now, finances next. One owner, passkey sign-in, Dutch first (English available).

Runs at `nisaba.anneliesweyts.be`, next to the webshop on the same VPS but isolated from it. See [deploy/README.md](deploy/README.md).

## What phase 1 covers

- **Sign-in with passkeys only.** One owner account, created through a single-use setup link. Ten recovery codes; a recovery code gives a restricted session that can only add a new passkey. Step-up confirmation for sensitive changes (IBAN, identity, numbering, passkeys).
- **Business profile.** Name, address, KBO number, IBAN (encrypted), VAT regime: the small business exemption (art. 56bis WBTW) by default, or the standard regime.
- **Clients.** Private persons and businesses, KBO and VAT number checks (VIES), Peppol directory lookup.
- **Invoices and credit notes.** Drafts with a live preview, gapless numbering per year (`2026-0001`, `C2026-0001`), Belgian structured reference (`+++123/4567/89012+++`), payments, credit notes. Issued documents are locked in the database.
- **Files.** A PDF and a Peppol BIS Billing 3.0 UBL file per issued document, stored encrypted with a hash check. Optional copy by e-mail to Accountable.
- **Stock and consignment.** Books, home stock and stores, every change recorded as a movement (never overwritten). Drop off copies at a store, record what it sold, and turn those sales into a draft invoice with the store's commission taken off. Outright sales to a store, book fair sales, gifts, damaged copies, stock counts and low-stock warnings.
- **Audit log.** Hash-chained and append-only; the security page can verify the chain.

Peppol sending is not wired to a provider yet: see [docs/peppol.md](docs/peppol.md).

## Stack

React Router 7 (framework mode, SSR) on Express, React 19, TypeScript, Tailwind v4, i18next (same choices as the webshop). PostgreSQL 16 with Drizzle ORM and hand-written SQL migrations, Zod, SimpleWebAuthn, @react-pdf/renderer.

## Run it with Docker

Needs Docker with Compose v2 and `openssl`. Everything runs in containers: the app and PostgreSQL. The database is on an internal network without internet access.

**1. Get the code and make the secrets (once)**

```bash
git clone https://github.com/Cegeuu/Nisaba.git && cd Nisaba
./deploy/make-secrets.sh
```

This creates `secrets/` with random database passwords and the master key. It's ignored by git. **Keep an offline copy of `secrets/master_key`**: without it, the encrypted data (IBAN, client contact details, invoice files) can't be read.

**2. Say where Nisaba is reached**

Create a `.env` next to `compose.yaml`:

```bash
# On your laptop:
NISABA_ORIGIN=http://localhost:3100
# On the VPS instead:
# NISABA_ORIGIN=https://nisaba.anneliesweyts.be
# NISABA_BIND=172.17.0.1      # see deploy/README.md, step 4
# SMTP_FROM=hallo@anneliesweyts.be
```

**3. Build, start and migrate**

```bash
docker compose up -d --build db app
docker compose run --rm migrate
```

The app listens on port 3100 of the host (only on 127.0.0.1 unless `NISABA_BIND` says otherwise).

**4. Create the account (once)**

```bash
docker compose run --rm migrate scripts/setup-link.mjs
```

This prints a link that works once, for 30 minutes. Open it, create the passkey and save the recovery codes. Locally, open it as `http://localhost:3100/...`.

**Updating**

```bash
git pull
docker compose up -d --build db app
docker compose run --rm migrate
```

**Handy commands**

```bash
docker compose ps                 # what's running
docker compose logs -f app        # app logs
docker compose down               # stop (data stays in the db-data volume)
```

On the VPS, Caddy from the webshop sits in front with https. Steps 4 to 7 of [deploy/README.md](deploy/README.md) cover Caddy, the egress allowlist and backups.

## Local development (without Docker)

Needs Node 22+ and PostgreSQL 16.

```bash
npm ci
cp .env.example .env            # fill MASTER_KEY: openssl rand -base64 32
```

Create the two roles and databases once (as a Postgres superuser):

```sql
CREATE ROLE nisaba_owner LOGIN PASSWORD 'owner-dev';
CREATE ROLE nisaba_app LOGIN PASSWORD 'app-dev' NOINHERIT;
CREATE DATABASE nisaba OWNER nisaba_owner;
CREATE DATABASE nisaba_test OWNER nisaba_owner;
```

Then:

```bash
npm run db:migrate
npm run setup-link              # prints a link to create the owner account
npm run dev                     # http://localhost:3000
```

Passkeys work on `http://localhost`; anywhere else the app requires https.

## Checks

```bash
npm run typecheck
npm run lint
npm test                        # unit + integration tests against nisaba_test
npm run build
```

CI runs the same checks plus `npm audit` on every pull request.

## Security model in short

- The app connects as `nisaba_app`, which cannot change the schema, delete issued documents, or edit the audit log, payments or stored files. Migrations and setup links use `nisaba_owner`.
- Session cookies are `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`; only a hash of the session token is stored. 30-minute idle lock, 12-hour maximum.
- CSRF: origin check plus a per-session token on every form.
- Strict Content Security Policy with a nonce per request; no inline styles or scripts.
- IBAN, client contact details and stored files are encrypted with AES-256-GCM under a master key that lives in a secret file.
- Outbound requests only go to an allowlist of hosts (VIES, Peppol directory, mail).
- Secrets are read from files (`NAME_FILE`) and never committed.
