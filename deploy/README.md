# Deploying Nisaba on the webshop VPS

Nisaba runs at **https://nisaba.anneliesweyts.be** on the same VPS as the webshop, isolated from it as the technical design describes. These are the one-time steps; they need root on the VPS once, and then only the `nisaba` user.

## 1. DNS

Add an `A` (and `AAAA`) record for `nisaba.anneliesweyts.be` pointing to the VPS. Caddy gets the certificate by itself.

## 2. A separate, unprivileged user with rootless Podman

```bash
sudo useradd --create-home --shell /bin/bash nisaba
sudo apt install podman podman-compose uidmap slirp4netns
sudo loginctl enable-linger nisaba      # keeps its containers running after logout
sudo chmod 0700 /home/nisaba
```

Nobody is added to the `docker` group (that equals root). From here on, work as `nisaba`:

```bash
sudo -iu nisaba
git clone https://github.com/Cegeuu/Nisaba.git app && cd app
```

## 3. Secrets and first start

Follow "Run it with Docker" in the [main README](../README.md): `./deploy/make-secrets.sh`, a `.env` with `NISABA_ORIGIN=https://nisaba.anneliesweyts.be`, `NISABA_BIND` (step 4 below) and `SMTP_FROM`, then `docker compose up -d --build db app` and `docker compose run --rm migrate`. With rootless Podman, use `podman-compose` with the same arguments.

`SMTP_FROM` must be her own address on anneliesweyts.be, with SPF, DKIM and DMARC set for the mail provider. Accountable only accepts invoices e-mailed from the address it knows. Put the mail login in `secrets/smtp_url` as `smtps://USER:PASSWORD@HOST:465`.

## 4. Let Caddy reach Nisaba

The webshop's Caddy runs in a container of the webshop's (rootful) Docker Compose project. Nisaba publishes port 3100 on the host only, never on the public interface:

- Set `NISABA_BIND` in `.env` to the Docker bridge gateway address that Caddy's container sees as the host (usually `172.17.0.1`; check with `ip addr show docker0`). The firewall already only allows 22, 80 and 443 from outside, so this port is not reachable from the internet.
- In the webshop repo, give the `web` service `extra_hosts: ["host.docker.internal:host-gateway"]` and add the site block from [`Caddyfile.nisaba`](Caddyfile.nisaba) to its Caddyfile.

The webshop containers share no network with Nisaba; they can only reach it the way the internet does, through Caddy and a passkey.

## 5. Create her account

```bash
docker compose run --rm migrate scripts/setup-link.mjs
```

This prints a single-use link valid for 30 minutes. Open it on her laptop, create the passkey, print the recovery codes, then add a second passkey on her phone under **Instellingen → Beveiliging**. The link stops working once an account exists.

## 6. Outbound traffic (egress allowlist)

The app only calls hosts on its built-in allowlist (VIES and the Peppol directory today). For defence in depth, run an egress proxy such as Stripe's Smokescreen with [`egress-acl.yaml`](egress-acl.yaml): set `SMOKESCREEN_IMAGE` to an image pinned by digest, start it with `--profile egress`, and set `NISABA_HTTPS_PROXY=http://egress:4750`. To make it binding rather than advisory, add a host firewall rule that drops outbound traffic from the Nisaba container subnet except to the proxy and the mail provider.

## 7. Backups

Nightly `pg_dump` (or pgBackRest) of the `nisaba` database, encrypted with restic, to an off-site EU bucket in a separate account whose key can add but not delete. Invoice PDFs and UBL files live in the database (encrypted), so the database backup covers them. Test a restore every quarter.

## Host checklist

- SSH keys only, no root login, no passwords; alert on every SSH login.
- Firewall: only 22, 80, 443 inbound.
- `unattended-upgrades` on.
- Caddy's admin API disabled (`admin off` in the global options).
