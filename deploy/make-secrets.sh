#!/bin/sh
# Creates ./secrets with random passwords and a master key, once.
# Usage: ./deploy/make-secrets.sh            (from the repository root)
# Never commit ./secrets. Keep an offline copy of secrets/master_key.
set -eu
cd "$(dirname "$0")/.."
if [ -e secrets/master_key ]; then
  echo "secrets/ already exists; not overwriting anything." >&2
  exit 1
fi
mkdir -p secrets
# The folder keeps other users on the host out. The files themselves must be
# readable inside the containers, which run as a different, unprivileged user.
chmod 0700 secrets
rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-40; }
owner="$(rand)"
app="$(rand)"
umask 0222
openssl rand -base64 32 > secrets/master_key
printf '%s\n' "$owner" > secrets/db_owner_password
printf '%s\n' "$app" > secrets/db_app_password
printf 'postgres://nisaba_app:%s@db:5432/nisaba\n' "$app" > secrets/database_url
printf 'postgres://nisaba_owner:%s@db:5432/nisaba\n' "$owner" > secrets/database_url_migrate
# Empty until a mail provider is chosen: smtps://USER:PASSWORD@HOST:465
: > secrets/smtp_url
echo "Created secrets/. Back up secrets/master_key somewhere offline now."
