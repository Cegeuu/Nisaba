-- Stock: titles, locations (home, stores, others) and stock movements.
-- Stock is never a number typed over: every change is a movement row, and the
-- count per title and location is the sum of its movements.

create table title (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  isbn text check (isbn ~ '^[0-9]{13}$'),
  format text check (length(format) <= 100),
  -- Matches the webshop's book slug: used for the cover image and, later, the
  -- webshop connection.
  webshop_slug text unique check (webshop_slug ~ '^[a-z0-9-]{1,80}$'),
  retail_price_cents bigint not null check (retail_price_cents between 0 and 100000000),
  cost_price_cents bigint check (cost_price_cents between 0 and 100000000),
  low_stock_threshold integer check (low_stock_threshold between 0 and 100000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table location (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('home', 'store', 'other')),
  name text not null check (length(name) between 1 and 200),
  -- A store is always billed through a client. Several stores can share one
  -- client (e.g. a chain that is invoiced centrally).
  client_id uuid references client(id),
  -- Commission the store keeps, in basis points (3000 = 30%).
  commission_bp integer check (commission_bp between 0 and 10000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'store') = (client_id is not null)),
  check (kind = 'store' or commission_bp is null)
);
create unique index location_one_home on location (kind) where kind = 'home';
insert into location (kind, name) values ('home', 'Thuis');

create table stock_movement (
  id uuid primary key default gen_random_uuid(),
  -- Movements recorded together (one drop-off of three titles) share a batch.
  batch_id uuid not null,
  title_id uuid not null references title(id),
  from_location_id uuid references location(id),
  to_location_id uuid references location(id),
  quantity integer not null check (quantity between 1 and 100000),
  reason text not null check (reason in
    ('opening', 'received', 'moved', 'returned', 'sold', 'gift', 'damaged', 'count_correction')),
  movement_date date not null,
  -- Retail price per copy at the time of a sale, for income and best sellers.
  unit_price_cents bigint check (unit_price_cents between 0 and 100000000),
  note text check (length(note) <= 500),
  created_at timestamptz not null default now(),
  check (from_location_id is distinct from to_location_id),
  check (case reason
    when 'opening' then from_location_id is null and to_location_id is not null
    when 'received' then from_location_id is null and to_location_id is not null
    when 'moved' then from_location_id is not null and to_location_id is not null
    when 'returned' then from_location_id is not null and to_location_id is not null
    when 'sold' then from_location_id is not null and to_location_id is null
    when 'gift' then from_location_id is not null and to_location_id is null
    when 'damaged' then from_location_id is not null and to_location_id is null
    when 'count_correction' then (from_location_id is null) <> (to_location_id is null)
  end),
  check (reason = 'sold' or unit_price_cents is null)
);
create index stock_movement_title on stock_movement (title_id, movement_date desc, created_at desc);
create index stock_movement_from on stock_movement (from_location_id);
create index stock_movement_to on stock_movement (to_location_id);

create trigger stock_movement_append_only before update or delete on stock_movement
  for each row execute function forbid_change();

-- Which sold copies are on which invoice. A link to a draft can be removed
-- (deleting the draft frees the sales again); a link to an issued invoice can't.
create table sale_invoice (
  movement_id uuid primary key references stock_movement(id),
  document_id uuid not null references document(id) on delete cascade
);
create index sale_invoice_document on sale_invoice (document_id);

create function sale_invoice_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from stock_movement where id = new.movement_id and reason = 'sold') then
      raise exception 'only sales can be invoiced';
    end if;
    if not exists (select 1 from document where id = new.document_id and status = 'draft' and doc_type = 'invoice') then
      raise exception 'sales can only be added to a draft invoice';
    end if;
    return new;
  end if;
  if exists (select 1 from document where id = old.document_id and status <> 'draft') then
    raise exception 'sale_invoice rows of issued documents are read-only';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'sale_invoice rows are not updated; delete and insert instead';
  end if;
  return old;
end $$;

create trigger sale_invoice_guard before insert or update or delete on sale_invoice
  for each row execute function sale_invoice_guard();

-- ---------------------------------------------------------------------------
-- Rights for the running app
-- ---------------------------------------------------------------------------

revoke all on title, location, stock_movement, sale_invoice from public;
grant select, insert, update on title, location to nisaba_app;
grant select, insert on stock_movement to nisaba_app;
grant select, insert, delete on sale_invoice to nisaba_app;
