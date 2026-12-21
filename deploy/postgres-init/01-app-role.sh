#!/bin/bash
# Runs once, when the database volume is first created: makes the restricted
# role the app connects with. Tables and grants come from the migrations.
set -euo pipefail
app_password="$(cat "$NISABA_APP_PASSWORD_FILE")"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$app_password" <<'SQL'
CREATE ROLE nisaba_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
