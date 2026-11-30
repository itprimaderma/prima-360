-- M2: Jubelio sync (PRD §5.1, §6.2). The background function maps API rows in TypeScript and hands each page
-- to one of the functions below, so every page is one idempotent transaction. Callable by service_role only.

alter table public.sync_runs add column heartbeat_at timestamptz;
create index orders_contact on public.orders (jubelio_contact_id);

-- ---------------------------------------------------------------------------------------------
-- Products: rows [{jubelio_item_id, sku, name}]
-- ---------------------------------------------------------------------------------------------
create or replace function public.sync_upsert_products(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare n_new int; n_changed int;
begin
  with src as (
    select r.jubelio_item_id, r.name,
           -- a SKU already owned by another item would violate products.sku unique: keep the row, drop the SKU
           case when exists (select 1 from public.products p where p.sku = r.sku and p.jubelio_item_id <> r.jubelio_item_id)
                then null else r.sku end as sku
    from jsonb_to_recordset(rows) as r(jubelio_item_id bigint, sku text, name text)
  ), up as (
    insert into public.products as p (jubelio_item_id, sku, name, is_active, synced_at)
    select jubelio_item_id, sku, name, true, now() from src
    on conflict (jubelio_item_id) do update
      set sku = excluded.sku, name = excluded.name, is_active = true, synced_at = now()
      where (p.sku, p.name, p.is_active) is distinct from (excluded.sku, excluded.name, true)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_new, n_changed from up;
  return jsonb_build_object('new', n_new, 'changed', n_changed);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Contacts: rows [{jubelio_contact_id, name, phone_raw, phone_normalized, phone_status, email, address_text, category}]
-- FR-S5: contacts with the same valid number become one customer; masked/missing contacts (marketplace buyers)
-- each get their own customer (identity = jubelio_contact_id, PRD §6.4). Jubelio wins for name/contact/address.
-- A contact keeps its customer_id unless its number changes, so manual merges (M3) survive later syncs.
-- ---------------------------------------------------------------------------------------------
create or replace function public.sync_upsert_contacts(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  ids bigint[];
  n_new int; n_changed int; n_cust_new int; n_cust_masked int := 0; n_orders int;
  rec record; cid uuid;
begin
  select array_agg((x ->> 'jubelio_contact_id')::bigint) into ids from jsonb_array_elements(rows) x;

  with up as (
    insert into public.jubelio_contacts as jc
      (jubelio_contact_id, name, phone_raw, phone_normalized, phone_status, email, address_text, category, synced_at)
    select r.jubelio_contact_id, r.name, r.phone_raw, r.phone_normalized, r.phone_status, r.email, r.address_text, r.category, now()
    from jsonb_to_recordset(rows) as r(jubelio_contact_id bigint, name text, phone_raw text, phone_normalized text,
                                      phone_status text, email text, address_text text, category text)
    on conflict (jubelio_contact_id) do update
      set name = excluded.name, phone_raw = excluded.phone_raw, phone_normalized = excluded.phone_normalized,
          phone_status = excluded.phone_status, email = excluded.email, address_text = excluded.address_text,
          category = excluded.category, synced_at = now(),
          customer_id = case when jc.phone_normalized is distinct from excluded.phone_normalized
                               or jc.phone_status is distinct from excluded.phone_status
                             then null else jc.customer_id end
      where (jc.name, jc.phone_raw, jc.phone_normalized, jc.phone_status, jc.email, jc.address_text, jc.category)
            is distinct from (excluded.name, excluded.phone_raw, excluded.phone_normalized, excluded.phone_status,
                              excluded.email, excluded.address_text, excluded.category)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_new, n_changed from up;

  -- one customer per valid number (the partial unique index customers_phone_key is the merge key)
  with up as (
    insert into public.customers as c (display_name, phone_normalized, phone_status, email, address_text, has_jubelio)
    select distinct on (jc.phone_normalized) jc.name, jc.phone_normalized, 'valid', jc.email, jc.address_text, true
    from public.jubelio_contacts jc
    where jc.jubelio_contact_id = any (ids) and jc.phone_status = 'valid' and jc.jubelio_contact_id > 0
    order by jc.phone_normalized, jc.jubelio_contact_id desc
    on conflict (phone_normalized) where phone_normalized is not null do update
      set display_name = excluded.display_name,
          email = coalesce(excluded.email, c.email),
          address_text = coalesce(excluded.address_text, c.address_text),
          has_jubelio = true
      where (c.display_name, c.email, c.address_text, c.has_jubelio)
            is distinct from (excluded.display_name, coalesce(excluded.email, c.email),
                              coalesce(excluded.address_text, c.address_text), true)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into n_cust_new from up;

  update public.jubelio_contacts jc set customer_id = c.id
  from public.customers c
  where jc.jubelio_contact_id = any (ids) and jc.phone_status = 'valid' and jc.customer_id is null
    and c.phone_normalized = jc.phone_normalized;

  -- masked/missing: one customer per contact (contact_id <= 0 are Jubelio placeholders, not people)
  for rec in
    select jc.id, jc.name, jc.phone_status, jc.email, jc.address_text
    from public.jubelio_contacts jc
    where jc.jubelio_contact_id = any (ids) and jc.phone_status <> 'valid' and jc.customer_id is null
      and jc.jubelio_contact_id > 0
  loop
    insert into public.customers (display_name, phone_status, email, address_text, has_jubelio)
    values (rec.name, rec.phone_status, rec.email, rec.address_text, true)
    returning id into cid;
    update public.jubelio_contacts set customer_id = cid where id = rec.id;
    n_cust_masked := n_cust_masked + 1;
  end loop;

  -- keep number-less customers in step with their (single) contact
  update public.customers c
  set display_name = jc.name, email = jc.email, address_text = jc.address_text, phone_status = jc.phone_status
  from public.jubelio_contacts jc
  where jc.jubelio_contact_id = any (ids) and jc.customer_id = c.id and jc.phone_status <> 'valid'
    and c.phone_normalized is null
    and (c.display_name, c.email, c.address_text, c.phone_status)
        is distinct from (jc.name, jc.email, jc.address_text, jc.phone_status);

  -- orders follow their contact (covers orders synced before the contact, and re-linked contacts)
  update public.orders o set customer_id = jc.customer_id
  from public.jubelio_contacts jc
  where jc.jubelio_contact_id = any (ids) and o.jubelio_contact_id = jc.jubelio_contact_id
    and o.customer_id is distinct from jc.customer_id;
  get diagnostics n_orders = row_count;

  return jsonb_build_object('new', n_new, 'changed', n_changed,
                            'customers_new', n_cust_new + n_cust_masked, 'orders_relinked', n_orders);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Orders: rows [{jubelio_order_id, jubelio_contact_id, channel, order_no, ordered_at, status, is_paid,
--                grand_total, last_modified_at, items: [{jubelio_detail_id, item_id, sku, product_name, qty, unit_price}]}]
-- Items are replaced per order, so edits and removed lines in Jubelio are mirrored exactly.
-- ---------------------------------------------------------------------------------------------
create or replace function public.sync_upsert_orders(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare n_new int; n_changed int; n_items int;
begin
  with src as (
    select * from jsonb_to_recordset(rows) as r(jubelio_order_id bigint, jubelio_contact_id bigint, channel text,
      order_no text, ordered_at timestamptz, status text, is_paid boolean, grand_total numeric, last_modified_at timestamptz)
  ), up as (
    insert into public.orders as o (jubelio_order_id, customer_id, jubelio_contact_id, channel, order_no, ordered_at,
                                    status, is_paid, grand_total, last_modified_at, synced_at)
    select s.jubelio_order_id, jc.customer_id, s.jubelio_contact_id, s.channel, s.order_no, s.ordered_at,
           s.status, s.is_paid, s.grand_total, s.last_modified_at, now()
    from src s left join public.jubelio_contacts jc on jc.jubelio_contact_id = s.jubelio_contact_id
    on conflict (jubelio_order_id) do update
      set customer_id = excluded.customer_id, jubelio_contact_id = excluded.jubelio_contact_id,
          channel = excluded.channel, order_no = excluded.order_no, ordered_at = excluded.ordered_at,
          status = excluded.status, is_paid = excluded.is_paid, grand_total = excluded.grand_total,
          last_modified_at = excluded.last_modified_at, synced_at = now()
      where (o.customer_id, o.jubelio_contact_id, o.channel, o.order_no, o.ordered_at, o.status, o.is_paid,
             o.grand_total, o.last_modified_at)
            is distinct from (excluded.customer_id, excluded.jubelio_contact_id, excluded.channel, excluded.order_no,
                              excluded.ordered_at, excluded.status, excluded.is_paid, excluded.grand_total,
                              excluded.last_modified_at)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_new, n_changed from up;

  delete from public.order_items oi
  using public.orders o
  where oi.order_id = o.id
    and o.jubelio_order_id in (select (x ->> 'jubelio_order_id')::bigint from jsonb_array_elements(rows) x);

  insert into public.order_items (order_id, jubelio_detail_id, product_id, sku, product_name, qty, unit_price)
  select o.id, i.jubelio_detail_id, p.id, i.sku, i.product_name, i.qty, i.unit_price
  from jsonb_array_elements(rows) x
  join public.orders o on o.jubelio_order_id = (x ->> 'jubelio_order_id')::bigint
  cross join jsonb_to_recordset(coalesce(x -> 'items', '[]')) as i(jubelio_detail_id bigint, item_id bigint, sku text,
                                                                     product_name text, qty numeric, unit_price numeric)
  left join public.products p on p.jubelio_item_id = i.item_id
  on conflict (jubelio_detail_id) do nothing; -- a detail id can only belong to one order; never fail the page on it
  get diagnostics n_items = row_count;

  return jsonb_build_object('new', n_new, 'changed', n_changed, 'items', n_items);
end $$;

revoke all on function public.sync_upsert_products(jsonb), public.sync_upsert_contacts(jsonb),
                       public.sync_upsert_orders(jsonb) from public, anon, authenticated;
grant execute on function public.sync_upsert_products(jsonb), public.sync_upsert_contacts(jsonb),
                          public.sync_upsert_orders(jsonb) to service_role;
