-- M1 foundation: roles, profiles, full schema (PRD §7.1), RLS (§7.3), explicit grants, private photo bucket.
-- Since Oct 2026 Supabase no longer auto-grants new public tables to the Data API, so every table below
-- carries explicit grants. Writes of Jubelio data happen only through service_role (Netlify Functions).

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Profiles & roles
-- ---------------------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  full_name text not null default '',
  role text not null default 'ba' check (role in ('admin', 'ba', 'developer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

/** Role of the signed-in user, or null when signed out / deactivated. */
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = (select auth.uid()) and p.is_active
$$;

create or replace function public.is_admin() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() = 'admin', false) $$;

/** admin or ba: may write operational data (skin analyses, reviews, follow-ups). */
create or replace function public.is_staff() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() in ('admin', 'ba'), false) $$;

/** any active account (admin, ba, developer). */
create or replace function public.can_read() returns boolean
language sql stable set search_path = '' as $$ select public.my_role() is not null $$;

/** "6281234567890" → "62812*****890" (FR-C2: phones are partially hidden from developers). */
create or replace function public.mask_phone(p text) returns text
language sql immutable set search_path = '' as $$
  select case when p is null or length(p) < 8 then p
              else left(p, 5) || repeat('*', length(p) - 8) || right(p, 3) end
$$;

-- ---------------------------------------------------------------------------------------------
-- Customers & Jubelio data
-- ---------------------------------------------------------------------------------------------

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  phone_normalized text,
  phone_status text not null default 'missing' check (phone_status in ('valid', 'masked', 'missing')),
  email text,
  gender text check (gender in ('female', 'male')),
  birth_date date,
  address_text text,
  has_jubelio boolean not null default false,
  has_linevu boolean not null default false,
  do_not_contact boolean not null default false,
  notes text,
  first_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- only usable numbers are merge keys; one customer per valid number (FR-S5)
  constraint customers_phone_valid check ((phone_status = 'valid') = (phone_normalized is not null))
);
create unique index customers_phone_key on public.customers (phone_normalized) where phone_normalized is not null;
create index customers_name_trgm on public.customers using gin (display_name extensions.gin_trgm_ops);
create index customers_phone_trgm on public.customers using gin (phone_normalized extensions.gin_trgm_ops);
create trigger customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

/** ba may only touch notes / do_not_contact on existing customers (PRD §7.3). */
create or replace function public.customers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.is_admin() or (select auth.role()) = 'service_role' then return new; end if;
  if (to_jsonb(new) - '{notes,do_not_contact,updated_at}'::text[])
     is distinct from (to_jsonb(old) - '{notes,do_not_contact,updated_at}'::text[]) then
    raise exception 'Hanya catatan dan penanda jangan-dihubungi yang boleh diubah' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger customers_guard before update on public.customers
  for each row execute function public.customers_guard();

create table public.jubelio_contacts (
  id uuid primary key default gen_random_uuid(),
  jubelio_contact_id bigint not null unique,
  customer_id uuid references public.customers (id) on delete set null,
  name text not null,
  phone_raw text,
  phone_normalized text,
  phone_status text not null default 'missing' check (phone_status in ('valid', 'masked', 'missing')),
  email text,
  address_text text,
  category text,
  source_channel text,
  synced_at timestamptz not null default now()
);
create index jubelio_contacts_customer on public.jubelio_contacts (customer_id);
create index jubelio_contacts_phone on public.jubelio_contacts (phone_normalized) where phone_normalized is not null;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  jubelio_item_id bigint not null unique,
  sku text unique,
  name text not null,
  is_active boolean not null default true,
  synced_at timestamptz not null default now()
);
create index products_name_trgm on public.products using gin (name extensions.gin_trgm_ops);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  jubelio_order_id bigint not null unique,
  customer_id uuid references public.customers (id) on delete set null,
  jubelio_contact_id bigint,
  channel text not null check (channel in ('shopee', 'tiktok', 'tokopedia', 'pos', 'other')),
  order_no text not null,
  ordered_at timestamptz not null,
  status text not null, -- Jubelio internal_status: COMPLETED, CANCELED, RETURNED, ...
  is_paid boolean not null default false,
  grand_total numeric(14, 0) not null default 0,
  last_modified_at timestamptz,
  synced_at timestamptz not null default now()
);
create index orders_customer_date on public.orders (customer_id, ordered_at desc);
create index orders_date on public.orders (ordered_at desc);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  jubelio_detail_id bigint unique,
  product_id uuid references public.products (id) on delete set null,
  sku text,
  product_name text not null,
  qty numeric(12, 2) not null,
  unit_price numeric(14, 0) not null default 0
);
create index order_items_order on public.order_items (order_id);

-- ---------------------------------------------------------------------------------------------
-- Skin analyses (LineVu)
-- ---------------------------------------------------------------------------------------------

create table public.skin_analyses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id) on delete cascade,
  measured_at date not null,
  linevu_name text not null,
  linevu_gender text check (linevu_gender in ('female', 'male')),
  linevu_birth_date date,
  skin_age smallint,
  redness_level smallint check (redness_level between 1 and 5),
  acne_level smallint check (acne_level between 1 and 5),
  skin_type text check (skin_type in ('dry', 'normal', 'oily', 'combination')),
  moisture_total smallint check (moisture_total between 0 and 100),
  moisture_t_zone smallint check (moisture_t_zone between 0 and 100),
  moisture_u_zone smallint check (moisture_u_zone between 0 and 100),
  skin_tone_level smallint check (skin_tone_level between 1 and 6),
  dark_circle_level smallint check (dark_circle_level between 1 and 4),
  status text not null default 'needs_review' check (status in ('needs_review', 'verified')),
  link_status text not null default 'unlinked' check (link_status in ('unlinked', 'linked')),
  file_hash text not null unique,
  consent_confirmed boolean not null default false,
  uploaded_by uuid references public.profiles (id) on delete set null,
  verified_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint skin_analyses_verified_needs_consent check (status <> 'verified' or consent_confirmed),
  constraint skin_analyses_link check ((link_status = 'linked') = (customer_id is not null))
);
create index skin_analyses_customer_date on public.skin_analyses (customer_id, measured_at desc);
-- FR-L4: one analysis per customer per measurement date
create unique index skin_analyses_customer_day on public.skin_analyses (customer_id, measured_at) where customer_id is not null;
create trigger skin_analyses_updated_at before update on public.skin_analyses
  for each row execute function public.set_updated_at();

create table public.skin_metrics (
  analysis_id uuid not null references public.skin_analyses (id) on delete cascade,
  metric text not null check (metric in ('pores', 'wrinkles', 'hidden_wrinkles', 'pigmentation', 'melanin', 'red',
                                         'brown', 'sebum', 'porphyrin', 'skin_tone', 'radiance')),
  avg_value smallint,
  age_group_avg smallint,
  grade text check (grade in ('good', 'normal', 'bad')),
  level smallint check (level between 1 and 5), -- sebum only
  photo_path text,
  primary key (analysis_id, metric)
);

create table public.skin_metric_zones (
  analysis_id uuid not null,
  metric text not null,
  zone_code text not null check (zone_code ~ '^[A-J]$'),
  value smallint,
  age_group_value smallint,
  skin_tone_index smallint, -- skin_tone only
  primary key (analysis_id, metric, zone_code),
  foreign key (analysis_id, metric) references public.skin_metrics (analysis_id, metric) on delete cascade
);

-- ---------------------------------------------------------------------------------------------
-- Matching, merges, follow-ups
-- ---------------------------------------------------------------------------------------------

create table public.match_reviews (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.skin_analyses (id) on delete cascade,
  candidate_customer_id uuid references public.customers (id) on delete cascade,
  score real,
  reason text not null check (reason in ('phone_exact', 'name_similar', 'phone_tail')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index match_reviews_pending on public.match_reviews (status, created_at) where status = 'pending';

create table public.customer_merges (
  id uuid primary key default gen_random_uuid(),
  from_customer_id uuid not null,
  into_customer_id uuid not null references public.customers (id) on delete cascade,
  merged_by uuid references public.profiles (id) on delete set null,
  merged_at timestamptz not null default now(),
  snapshot jsonb not null,
  undone_at timestamptz
);

create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  body text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger message_templates_updated_at before update on public.message_templates
  for each row execute function public.set_updated_at();

create table public.followups (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_text text,
  template_id uuid references public.message_templates (id) on delete set null,
  message_text text,
  planned_date date not null,
  status text not null default 'planned' check (status in ('planned', 'sent', 'replied', 'bought', 'cancelled')),
  sent_at timestamptz,
  outcome_note text,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index followups_status_date on public.followups (status, planned_date);
create index followups_customer on public.followups (customer_id);
create trigger followups_updated_at before update on public.followups
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Sync bookkeeping & audit
-- ---------------------------------------------------------------------------------------------

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('scheduled', 'manual')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stats jsonb not null default '{}',
  error_text text,
  requested_by uuid references public.profiles (id) on delete set null
);
create index sync_runs_started on public.sync_runs (started_at desc);
-- FR-S2: never two syncs at once
create unique index sync_runs_one_active on public.sync_runs ((true)) where status in ('queued', 'running');

create table public.sync_cursors (
  source text primary key,
  last_modified_at timestamptz,
  state jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid,
  action text not null,
  entity text,
  entity_id text,
  meta jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_logs_at on public.audit_logs (at desc);

/** Records the caller's own sign-in (FR-A4). Callable by any signed-in user; can only log itself. */
create or replace function public.log_login() returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_logs (user_id, action, entity, entity_id)
  select auth.uid(), 'login', 'profiles', auth.uid()::text where auth.uid() is not null
$$;

/** Generic row audit for sensitive tables (merges, reviews, deletions). */
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id', ''),
          case when tg_op = 'UPDATE' then jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new))
               when tg_op = 'DELETE' then jsonb_build_object('old', to_jsonb(old))
               else jsonb_build_object('new', to_jsonb(new)) end);
  return coalesce(new, old);
end $$;
create trigger audit_match_reviews after update on public.match_reviews
  for each row when (old.status is distinct from new.status) execute function public.audit_row();
create trigger audit_customer_merges after insert or update on public.customer_merges
  for each row execute function public.audit_row();
create trigger audit_customers_delete after delete on public.customers
  for each row execute function public.audit_row();
create trigger audit_profiles after update on public.profiles
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------------------------
-- Read views for developers (FR-C2: phone numbers partially hidden)
-- Views run as their owner, so each one filters on can_read() itself.
-- ---------------------------------------------------------------------------------------------

create view public.customer_directory with (security_barrier) as
  select c.id, c.display_name,
         case when public.my_role() = 'developer' then public.mask_phone(c.phone_normalized) else c.phone_normalized end as phone,
         c.phone_status, c.gender, c.birth_date, c.has_jubelio, c.has_linevu, c.do_not_contact, c.first_seen_at,
         c.created_at, c.updated_at
  from public.customers c
  where public.can_read();

create view public.staff_directory with (security_barrier) as
  select p.id, p.username, p.full_name, p.role, p.is_active from public.profiles p where public.can_read();

-- ---------------------------------------------------------------------------------------------
-- Row Level Security (PRD §7.3)
-- ---------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.jubelio_contacts enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.skin_analyses enable row level security;
alter table public.skin_metrics enable row level security;
alter table public.skin_metric_zones enable row level security;
alter table public.match_reviews enable row level security;
alter table public.customer_merges enable row level security;
alter table public.message_templates enable row level security;
alter table public.followups enable row level security;
alter table public.sync_runs enable row level security;
alter table public.sync_cursors enable row level security;
alter table public.audit_logs enable row level security;

-- profiles: admin sees all; everyone sees own row. Writes go through the admin-users function (service_role).
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());

-- customers: admin/ba read full rows; developers use customer_directory (masked).
create policy customers_select on public.customers for select to authenticated using (public.is_staff());
create policy customers_insert on public.customers for insert to authenticated
  with check (public.is_admin() or (public.is_staff() and not has_jubelio)); -- ba: "new LineVu-only customer"
create policy customers_update on public.customers for update to authenticated
  using (public.is_staff()) with check (public.is_staff()); -- column limits for ba: customers_guard
create policy customers_delete on public.customers for delete to authenticated using (public.is_admin());

-- Jubelio mirror: read-only for users; written only by the sync (service_role bypasses RLS).
create policy jubelio_contacts_select on public.jubelio_contacts for select to authenticated using (public.is_staff());
create policy products_select on public.products for select to authenticated using (public.can_read());
create policy orders_select on public.orders for select to authenticated using (public.can_read());
create policy order_items_select on public.order_items for select to authenticated using (public.can_read());

-- skin_*, match_reviews, customer_merges, followups: read all roles; write admin/ba; delete admin
-- (followups: ba may delete its CRUD rows).
create policy skin_analyses_select on public.skin_analyses for select to authenticated using (public.can_read());
create policy skin_analyses_insert on public.skin_analyses for insert to authenticated with check (public.is_staff());
create policy skin_analyses_update on public.skin_analyses for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy skin_analyses_delete on public.skin_analyses for delete to authenticated using (public.is_admin());

create policy skin_metrics_select on public.skin_metrics for select to authenticated using (public.can_read());
create policy skin_metrics_insert on public.skin_metrics for insert to authenticated with check (public.is_staff());
create policy skin_metrics_update on public.skin_metrics for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy skin_metrics_delete on public.skin_metrics for delete to authenticated using (public.is_admin());

create policy skin_metric_zones_select on public.skin_metric_zones for select to authenticated using (public.can_read());
create policy skin_metric_zones_insert on public.skin_metric_zones for insert to authenticated with check (public.is_staff());
create policy skin_metric_zones_update on public.skin_metric_zones for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy skin_metric_zones_delete on public.skin_metric_zones for delete to authenticated using (public.is_admin());

create policy match_reviews_select on public.match_reviews for select to authenticated using (public.can_read());
create policy match_reviews_insert on public.match_reviews for insert to authenticated with check (public.is_staff());
create policy match_reviews_update on public.match_reviews for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy match_reviews_delete on public.match_reviews for delete to authenticated using (public.is_admin());

create policy customer_merges_select on public.customer_merges for select to authenticated using (public.can_read());
create policy customer_merges_insert on public.customer_merges for insert to authenticated with check (public.is_staff());
create policy customer_merges_update on public.customer_merges for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy followups_select on public.followups for select to authenticated using (public.can_read());
create policy followups_insert on public.followups for insert to authenticated with check (public.is_staff());
create policy followups_update on public.followups for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy followups_delete on public.followups for delete to authenticated using (public.is_staff());

create policy message_templates_select on public.message_templates for select to authenticated using (public.can_read());
create policy message_templates_insert on public.message_templates for insert to authenticated with check (public.is_admin());
create policy message_templates_update on public.message_templates for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy message_templates_delete on public.message_templates for delete to authenticated using (public.is_admin());

-- sync: all roles read run history; cursors are for admin/developer; writes via service_role only.
create policy sync_runs_select on public.sync_runs for select to authenticated using (public.can_read());
create policy sync_cursors_select on public.sync_cursors for select to authenticated
  using (public.my_role() in ('admin', 'developer'));

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (public.my_role() in ('admin', 'developer'));

-- ---------------------------------------------------------------------------------------------
-- Grants (explicit; nothing for anon). RLS above decides which rows/app-roles actually pass.
-- ---------------------------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, public;

grant select on public.profiles, public.jubelio_contacts, public.products, public.orders, public.order_items,
                public.sync_runs, public.sync_cursors, public.audit_logs to authenticated;
grant select, insert, update, delete on public.customers, public.skin_analyses, public.skin_metrics,
                public.skin_metric_zones, public.match_reviews, public.customer_merges, public.followups,
                public.message_templates to authenticated;
grant select on public.customer_directory, public.staff_directory to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

grant execute on function public.my_role(), public.is_admin(), public.is_staff(), public.can_read(),
                public.mask_phone(text), public.log_login() to authenticated;
grant execute on all functions in schema public to service_role;

-- ---------------------------------------------------------------------------------------------
-- Storage: private bucket for skin photos, path {analysis_id}/{metric}.webp, viewed via signed URLs.
-- ---------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('skin-photos', 'skin-photos', false, 2097152, array['image/webp'])
on conflict (id) do nothing;

create policy skin_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'skin-photos' and public.can_read());
create policy skin_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'skin-photos' and public.is_staff());
create policy skin_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'skin-photos' and public.is_staff()) with check (bucket_id = 'skin-photos' and public.is_staff());
create policy skin_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'skin-photos' and public.is_admin());
