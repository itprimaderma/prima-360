-- Sprint 1 (1): richer POS data from Jubelio. Verified on 300 POS order details + 40 POS contacts (30 Nov 2026):
-- salesman (= BA) on 86% of orders, cashier on all, payment via pos_payment (QRIS/Kas/Debit), promotions and free
-- gifts on items, loyalty points rarely used, one outlet ("Pusat"). Contact details hold the registration date and
-- (empty today, to be filled by cashiers) birthday and gender.

-- ---------------------------------------------------------------------------------------------
-- Orders and items
-- ---------------------------------------------------------------------------------------------
alter table public.orders
  add column location_name text,
  add column salesman_id bigint,
  add column salesman_name text,
  add column cashier text,
  add column payment_methods text[] not null default '{}',
  add column points_gained numeric(10, 2) not null default 0,
  add column is_shipped boolean not null default false,
  add column discount_total numeric(14, 0) not null default 0,
  -- which mapping produced the row; POS orders below the current version are re-read once (see netlify/lib/sync.ts)
  add column detail_version smallint not null default 1;
create index orders_pos_refresh on public.orders (channel, detail_version) where channel = 'pos';
create index orders_salesman on public.orders (salesman_id) where salesman_id is not null;

alter table public.order_items
  add column is_free_gift boolean not null default false,
  add column promotion_name text;

-- Jubelio salesmen (= BAs at the counter). profile_id links one to an app account (Sprint 1 item 2).
create table public.jubelio_salesmen (
  salesman_id bigint primary key,
  name text not null,
  profile_id uuid unique references public.profiles (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table public.jubelio_salesmen enable row level security;
create policy jubelio_salesmen_select on public.jubelio_salesmen for select to authenticated using (public.can_read());
create policy jubelio_salesmen_update on public.jubelio_salesmen for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, update (profile_id) on public.jubelio_salesmen to authenticated;
grant all on public.jubelio_salesmen to service_role;

-- ---------------------------------------------------------------------------------------------
-- Contacts: details only exist per contact (GET /contacts/{id}); read for store customers
-- ---------------------------------------------------------------------------------------------
alter table public.jubelio_contacts
  add column registered_at timestamptz,
  add column birth_date date,
  add column gender text check (gender in ('female', 'male')),
  add column is_loyalty_member boolean,
  add column details_synced_at timestamptz;

/**
 * Store customers' contacts whose details are missing or older than a week (sync phase "contact_details").
 * p_min/p_max: tests only, to stay inside their fictional id range.
 */
create or replace function public.sync_contacts_needing_details(p_limit int, p_min bigint default null, p_max bigint default null)
returns setof bigint
language sql stable set search_path = '' as $$
  select jc.jubelio_contact_id from public.jubelio_contacts jc
  where jc.jubelio_contact_id > 0
    and (p_min is null or jc.jubelio_contact_id >= p_min) and (p_max is null or jc.jubelio_contact_id <= p_max)
    and (jc.details_synced_at is null or jc.details_synced_at < now() - interval '7 days')
    and (jc.category ~* '(primaderma center|pelanggan ho|pelanggan event|atopan)'
         or exists (select 1 from public.orders o where o.jubelio_contact_id = jc.jubelio_contact_id and o.channel = 'pos'))
  order by jc.details_synced_at nulls first, jc.jubelio_contact_id
  limit p_limit
$$;

/**
 * rows [{jubelio_contact_id, registered_at, birth_date, gender, is_loyalty_member, failed?}]. Jubelio wins when it has a
 * value. failed=true only stamps details_synced_at, so an unreadable contact is retried next week, not in a loop.
 */
create or replace function public.sync_contact_details(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare n int; n_cust int;
begin
  update public.jubelio_contacts jc
  set registered_at = case when r.failed then jc.registered_at else r.registered_at end,
      birth_date = case when r.failed then jc.birth_date else r.birth_date end,
      gender = case when r.failed then jc.gender else r.gender end,
      is_loyalty_member = case when r.failed then jc.is_loyalty_member else r.is_loyalty_member end,
      details_synced_at = now()
  from jsonb_to_recordset(rows) as r(jubelio_contact_id bigint, registered_at timestamptz, birth_date date,
                                     gender text, is_loyalty_member boolean, failed boolean)
  where jc.jubelio_contact_id = r.jubelio_contact_id;
  get diagnostics n = row_count;

  update public.customers c
  set birth_date = coalesce(jc.birth_date, c.birth_date), gender = coalesce(jc.gender, c.gender)
  from public.jubelio_contacts jc
  where jc.customer_id = c.id
    and jc.jubelio_contact_id in (select (x ->> 'jubelio_contact_id')::bigint from jsonb_array_elements(rows) x)
    and (jc.birth_date is not null or jc.gender is not null)
    and (c.birth_date, c.gender) is distinct from (coalesce(jc.birth_date, c.birth_date), coalesce(jc.gender, c.gender));
  get diagnostics n_cust = row_count;
  return jsonb_build_object('details', n, 'customers_updated', n_cust);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Orders upsert (replaces 20261127000002): + POS fields, salesmen, free gifts / promotions on items
-- ---------------------------------------------------------------------------------------------
create or replace function public.sync_upsert_orders(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare n_new int; n_changed int; n_items int;
begin
  insert into public.jubelio_salesmen as s (salesman_id, name)
  select distinct on (r.salesman_id) r.salesman_id, r.salesman_name
  from jsonb_to_recordset(rows) as r(salesman_id bigint, salesman_name text)
  where r.salesman_id is not null and r.salesman_name is not null
  order by r.salesman_id
  on conflict (salesman_id) do update set name = excluded.name, last_seen_at = now()
    where s.name is distinct from excluded.name or s.last_seen_at < now() - interval '1 hour';

  with src as (
    select * from jsonb_to_recordset(rows) as r(jubelio_order_id bigint, jubelio_contact_id bigint, channel text,
      order_no text, ordered_at timestamptz, status text, is_paid boolean, grand_total numeric, last_modified_at timestamptz,
      location_name text, salesman_id bigint, salesman_name text, cashier text, payment_methods text[],
      points_gained numeric, is_shipped boolean, discount_total numeric, detail_version smallint)
  ), up as (
    insert into public.orders as o (jubelio_order_id, customer_id, jubelio_contact_id, channel, order_no, ordered_at,
                                    status, is_paid, grand_total, last_modified_at, location_name, salesman_id,
                                    salesman_name, cashier, payment_methods, points_gained, is_shipped, discount_total,
                                    detail_version, synced_at)
    select s.jubelio_order_id, jc.customer_id, s.jubelio_contact_id, s.channel, s.order_no, s.ordered_at,
           s.status, s.is_paid, s.grand_total, s.last_modified_at, s.location_name, s.salesman_id, s.salesman_name,
           s.cashier, coalesce(s.payment_methods, '{}'), coalesce(s.points_gained, 0), coalesce(s.is_shipped, false),
           coalesce(s.discount_total, 0), coalesce(s.detail_version, 1), now()
    from src s left join public.jubelio_contacts jc on jc.jubelio_contact_id = s.jubelio_contact_id
    on conflict (jubelio_order_id) do update
      set customer_id = excluded.customer_id, jubelio_contact_id = excluded.jubelio_contact_id,
          channel = excluded.channel, order_no = excluded.order_no, ordered_at = excluded.ordered_at,
          status = excluded.status, is_paid = excluded.is_paid, grand_total = excluded.grand_total,
          last_modified_at = excluded.last_modified_at, location_name = excluded.location_name,
          salesman_id = excluded.salesman_id, salesman_name = excluded.salesman_name, cashier = excluded.cashier,
          payment_methods = excluded.payment_methods, points_gained = excluded.points_gained,
          is_shipped = excluded.is_shipped, discount_total = excluded.discount_total,
          detail_version = excluded.detail_version, synced_at = now()
      where (o.customer_id, o.jubelio_contact_id, o.channel, o.order_no, o.ordered_at, o.status, o.is_paid,
             o.grand_total, o.last_modified_at, o.location_name, o.salesman_id, o.salesman_name, o.cashier,
             o.payment_methods, o.points_gained, o.is_shipped, o.discount_total, o.detail_version)
            is distinct from (excluded.customer_id, excluded.jubelio_contact_id, excluded.channel, excluded.order_no,
                              excluded.ordered_at, excluded.status, excluded.is_paid, excluded.grand_total,
                              excluded.last_modified_at, excluded.location_name, excluded.salesman_id,
                              excluded.salesman_name, excluded.cashier, excluded.payment_methods,
                              excluded.points_gained, excluded.is_shipped, excluded.discount_total,
                              excluded.detail_version)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_new, n_changed from up;

  delete from public.order_items oi
  using public.orders o
  where oi.order_id = o.id
    and o.jubelio_order_id in (select (x ->> 'jubelio_order_id')::bigint from jsonb_array_elements(rows) x);

  insert into public.order_items (order_id, jubelio_detail_id, product_id, sku, product_name, qty, unit_price,
                                  is_free_gift, promotion_name)
  select o.id, i.jubelio_detail_id, p.id, i.sku, i.product_name, i.qty, i.unit_price,
         coalesce(i.is_free_gift, false), i.promotion_name
  from jsonb_array_elements(rows) x
  join public.orders o on o.jubelio_order_id = (x ->> 'jubelio_order_id')::bigint
  cross join jsonb_to_recordset(coalesce(x -> 'items', '[]')) as i(jubelio_detail_id bigint, item_id bigint, sku text,
                                                                     product_name text, qty numeric, unit_price numeric,
                                                                     is_free_gift boolean, promotion_name text)
  left join public.products p on p.jubelio_item_id = i.item_id
  on conflict (jubelio_detail_id) do nothing; -- a detail id can only belong to one order; never fail the page on it
  get diagnostics n_items = row_count;

  return jsonb_build_object('new', n_new, 'changed', n_changed, 'items', n_items);
end $$;

revoke all on function public.sync_contacts_needing_details(int, bigint, bigint), public.sync_contact_details(jsonb)
  from public, anon, authenticated;
grant execute on function public.sync_contacts_needing_details(int, bigint, bigint), public.sync_contact_details(jsonb) to service_role;
