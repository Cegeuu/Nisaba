-- Nisaba phase 1: accounts, sessions, audit log, business profile, clients and invoices.
--
-- Runs as the migration role (owner of all tables). The running app connects as
-- `nisaba_app`, which gets only the rights listed at the bottom of this file:
-- it can never UPDATE or DELETE audit events, payments, deliveries or stored
-- invoice files, and triggers stop it from changing an issued invoice.

-- ---------------------------------------------------------------------------
-- Owner account and credentials
-- ---------------------------------------------------------------------------

create table app_user (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(display_name) between 1 and 120),
  email text not null check (length(email) between 3 and 254),
  locale text not null default 'nl' check (locale in ('nl', 'en')),
  idle_timeout_minutes integer not null default 30 check (idle_timeout_minutes between 5 and 240),
  created_at timestamptz not null default now()
);
-- Nisaba has exactly one owner. A second row is impossible.
create unique index app_user_single_owner on app_user ((true));

create table passkey (
  id text primary key, -- WebAuthn credential id, base64url
  user_id uuid not null references app_user (id),
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_type text not null,
  backed_up boolean not null default false,
  nickname text not null check (length(nickname) between 1 and 60),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkey_user_idx on passkey (user_id);

create table session (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique, -- sha256 of the cookie token; the token itself is never stored
  user_id uuid not null references app_user (id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null, -- absolute lifetime
  reauth_at timestamptz, -- last passkey touch, for step-up checks
  restricted boolean not null default false, -- signed in with a recovery code: may only add a passkey
  user_agent text,
  revoked_at timestamptz
);
create index session_user_idx on session (user_id);

create table recovery_code (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_user (id),
  code_hash text not null, -- argon2id
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table setup_token (
  token_hash bytea primary key,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table auth_challenge (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  purpose text not null check (purpose in ('setup', 'login', 'reauth', 'add-passkey')),
  session_id uuid references session (id) on delete cascade,
  expires_at timestamptz not null
);

-- ---------------------------------------------------------------------------
-- Audit log: insert-only and hash-chained
-- ---------------------------------------------------------------------------

create table audit_event (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null, -- 'owner', 'system' or 'cli'
  action text not null,
  entity text,
  entity_id text,
  ip text,
  summary jsonb not null default '{}'::jsonb,
  prev_hash bytea,
  hash bytea not null
);

create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% rows are append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;

create trigger audit_event_append_only before update or delete on audit_event
  for each row execute function forbid_change();

-- ---------------------------------------------------------------------------
-- Business profile (one row)
-- ---------------------------------------------------------------------------

create table business_profile (
  id integer primary key default 1 check (id = 1),
  legal_name text not null,
  trade_name text,
  street text not null,
  postal_code text not null,
  city text not null,
  country char(2) not null default 'BE',
  enterprise_number text not null check (enterprise_number ~ '^[01][0-9]{9}$'),
  vat_registered boolean not null default true,
  iban_enc text not null, -- encrypted with the app key
  bic text,
  email text not null,
  phone text,
  website text,
  payment_terms_days integer not null default 30 check (payment_terms_days between 0 and 120),
  vat_regime text not null default 'exempt_small' check (vat_regime in ('exempt_small', 'standard')),
  vat_regime_since date not null default current_date,
  accountable_copy_enabled boolean not null default false,
  accountable_address text not null default 'revenue@accountable.eu',
  invoice_footer text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Clients
-- ---------------------------------------------------------------------------

create table client (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('company', 'person')),
  name text not null check (length(name) between 1 and 200),
  contact_name text,
  street text not null,
  postal_code text not null,
  city text not null,
  country char(2) not null check (country ~ '^[A-Z]{2}$'),
  vat_number text check (vat_number ~ '^[A-Z]{2}[0-9A-Z]{2,13}$'),
  vat_checked_at timestamptz,
  vat_check_valid boolean,
  vat_check_name text,
  peppol_id text check (peppol_id ~ '^[0-9]{4}:[0-9A-Za-z.\-]{1,50}$'),
  peppol_checked_at timestamptz,
  peppol_reachable boolean,
  email_enc text, -- encrypted
  phone_enc text, -- encrypted
  language text not null default 'nl' check (language in ('nl', 'en')),
  payment_terms_days integer check (payment_terms_days between 0 and 120),
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'company' or vat_number is null)
);
create index client_name_idx on client (lower(name));

create table line_template (
  id uuid primary key default gen_random_uuid(),
  description text not null check (length(description) between 1 and 500),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  supply_kind text not null check (supply_kind in ('goods', 'services')),
  vat_rate integer not null check (vat_rate in (0, 6, 12, 21)),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Invoices and credit notes
-- ---------------------------------------------------------------------------

create table number_sequence (
  doc_type text not null check (doc_type in ('invoice', 'credit_note')),
  year integer not null check (year between 2000 and 2999),
  next_value integer not null check (next_value >= 1),
  primary key (doc_type, year)
);

create table document (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('invoice', 'credit_note')),
  status text not null default 'draft' check (status in ('draft', 'issued', 'paid')),
  number text unique,
  client_id uuid not null references client (id),
  client_snapshot jsonb,
  seller_snapshot jsonb,
  language text not null default 'nl' check (language in ('nl', 'en')),
  issue_date date,
  supply_date date,
  due_date date,
  currency char(3) not null default 'EUR' check (currency = 'EUR'),
  vat_regime text check (vat_regime in ('exempt_small', 'standard')),
  structured_ref text check (structured_ref ~ '^[0-9]{12}$'),
  buyer_reference text,
  public_note text,
  subtotal_cents bigint not null default 0,
  vat_cents bigint not null default 0,
  total_cents bigint not null default 0,
  credited_document_id uuid references document (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  issued_at timestamptz,
  check (doc_type = 'credit_note' or credited_document_id is null),
  check (status = 'draft' or (number is not null and issue_date is not null and due_date is not null
    and client_snapshot is not null and seller_snapshot is not null and vat_regime is not null
    and issued_at is not null))
);
create index document_client_idx on document (client_id);
create index document_status_idx on document (status);

create table document_line (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references document (id) on delete cascade,
  position integer not null,
  description text not null check (length(description) between 1 and 500),
  quantity_milli bigint not null check (quantity_milli > 0), -- 1 = 0.001 units
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  supply_kind text not null check (supply_kind in ('goods', 'services')),
  vat_rate integer not null check (vat_rate in (0, 6, 12, 21)), -- the normal rate for this item
  vat_category text check (vat_category in ('S', 'E', 'AE', 'O', 'Z')), -- filled at issue
  applied_vat_rate integer, -- filled at issue: the rate actually charged
  net_cents bigint not null default 0
);
create index document_line_doc_idx on document_line (document_id, position);

create table payment (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references document (id),
  amount_cents bigint not null check (amount_cents <> 0),
  paid_on date not null,
  method text not null default 'transfer' check (method in ('transfer', 'cash', 'card', 'other')),
  note text,
  created_at timestamptz not null default now()
);
create index payment_doc_idx on payment (document_id);

create table delivery (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references document (id),
  channel text not null check (channel in ('peppol', 'email', 'accountable_copy', 'manual')),
  recipient text,
  status text not null check (status in ('sent', 'failed', 'manual')),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now()
);
create index delivery_doc_idx on delivery (document_id);

create table document_file (
  document_id uuid not null references document (id),
  kind text not null check (kind in ('pdf', 'ubl')),
  content_enc bytea not null, -- encrypted with the app key
  sha256 bytea not null, -- hash of the plain file, proves it was not changed
  created_at timestamptz not null default now(),
  primary key (document_id, kind)
);

-- An issued invoice or credit note is final. Only its status may move forward
-- (issued -> paid, and back to issued if a payment is reversed).
create function document_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'issued documents cannot be deleted' using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;

  if old.status <> 'draft' then
    if new.status = 'draft' then
      raise exception 'an issued document cannot go back to draft' using errcode = 'insufficient_privilege';
    end if;
    if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'issued documents are read-only' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

create trigger document_guard before update or delete on document
  for each row execute function document_guard();

create function document_line_guard() returns trigger language plpgsql as $$
declare
  doc_status text;
begin
  select status into doc_status from document
    where id = coalesce(new.document_id, old.document_id);
  -- A cascading delete of a draft document finds no parent row any more.
  if doc_status is not null and doc_status <> 'draft' then
    raise exception 'lines of an issued document are read-only' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create trigger document_line_guard before insert or update or delete on document_line
  for each row execute function document_line_guard();

create trigger payment_append_only before update or delete on payment
  for each row execute function forbid_change();
create trigger delivery_append_only before update or delete on delivery
  for each row execute function forbid_change();
create trigger document_file_append_only before update or delete on document_file
  for each row execute function forbid_change();

-- ---------------------------------------------------------------------------
-- Rights for the running app
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from public;
grant usage on schema public to nisaba_app;

grant select, insert, update on app_user to nisaba_app;
grant select, insert, update, delete on passkey, session, recovery_code, auth_challenge to nisaba_app;
grant select, update on setup_token to nisaba_app;
grant select, insert on audit_event to nisaba_app;
grant usage on sequence audit_event_id_seq to nisaba_app;
grant select, insert, update on business_profile to nisaba_app;
grant select, insert, update on client to nisaba_app;
grant select, insert, update, delete on line_template to nisaba_app;
grant select, insert, update on number_sequence to nisaba_app;
grant select, insert, update, delete on document, document_line to nisaba_app;
grant select, insert on payment, delivery, document_file to nisaba_app;
