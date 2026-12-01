-- Roles (owner's decision, 1 Dec 2026): BA, Supervisor, Admin, Super Admin (+ the hidden technical Developer).
--   ba          serves own customers: tasks, follow-ups, LineVu upload/review, notes
--   supervisor  + every BA's customers and performance, merge customers, data quality (view), sales on screen
--   admin       + exports, templates & rules, run sync, audit log & storage (view)
--   super_admin + user accounts & BA links, permanent deletion
--   developer   read-only, phone numbers masked (unchanged)
-- Existing admins become super admins. The app reads the same matrix from src/lib/permissions.ts.

alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('ba', 'supervisor', 'admin', 'super_admin', 'developer'));
update public.profiles set role = 'super_admin' where role = 'admin';

/** Anyone who serves customers (writes follow-ups, LineVu, notes). */
create or replace function public.is_staff() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() in ('ba', 'supervisor', 'admin', 'super_admin'), false) $$;
/** Supervisor and up: all BAs, merging customers, sales on screen. */
create or replace function public.is_supervisor() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() in ('supervisor', 'admin', 'super_admin'), false) $$;
/** Admin and up: exports, templates, rules, deleting skin data. */
create or replace function public.is_admin() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() in ('admin', 'super_admin'), false) $$;
/** Accounts, BA links, permanent deletion. */
create or replace function public.is_super_admin() returns boolean
language sql stable set search_path = '' as $$ select coalesce(public.my_role() = 'super_admin', false) $$;
grant execute on function public.is_supervisor(), public.is_super_admin() to authenticated, service_role;

-- policies
drop policy audit_logs_select on public.audit_logs;
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (public.my_role() in ('admin', 'super_admin', 'developer'));
drop policy client_errors_select on public.client_errors;
create policy client_errors_select on public.client_errors for select to authenticated
  using (public.my_role() in ('admin', 'super_admin', 'developer'));
drop policy sync_cursors_select on public.sync_cursors;
create policy sync_cursors_select on public.sync_cursors for select to authenticated
  using (public.my_role() in ('admin', 'super_admin', 'developer'));
drop policy customer_merges_insert on public.customer_merges;
create policy customer_merges_insert on public.customer_merges for insert to authenticated with check (public.is_supervisor());
drop policy customer_merges_update on public.customer_merges;
create policy customer_merges_update on public.customer_merges for update to authenticated
  using (public.is_supervisor()) with check (public.is_supervisor());
drop policy jubelio_salesmen_update on public.jubelio_salesmen;
create policy jubelio_salesmen_update on public.jubelio_salesmen for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy customers_delete on public.customers;
create policy customers_delete on public.customers for delete to authenticated using (public.is_super_admin());

CREATE OR REPLACE FUNCTION public.merge_customers(p_from uuid, p_into uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f public.customers; i public.customers; mid uuid; moved jsonb;
begin
  if not public.is_supervisor() then raise exception 'Hanya supervisor ke atas yang boleh menggabungkan pelanggan' using errcode = '42501'; end if;
  if p_from = p_into then raise exception 'Pilih dua pelanggan yang berbeda' using errcode = '22023'; end if;
  select * into f from public.customers where id = p_from for update;
  select * into i from public.customers where id = p_into for update;
  if f.id is null or i.id is null then raise exception 'Pelanggan tidak ditemukan' using errcode = 'P0002'; end if;
  if exists (select 1 from public.skin_analyses a join public.skin_analyses b on a.measured_at = b.measured_at
             where a.customer_id = p_from and b.customer_id = p_into) then
    raise exception 'Keduanya punya hasil LineVu pada tanggal yang sama. Periksa dulu hasil ganda itu.' using errcode = 'P0001';
  end if;

  moved := jsonb_build_object(
    'contacts', (select coalesce(jsonb_agg(id), '[]') from public.jubelio_contacts where customer_id = p_from),
    'orders', (select coalesce(jsonb_agg(id), '[]') from public.orders where customer_id = p_from),
    'analyses', (select coalesce(jsonb_agg(id), '[]') from public.skin_analyses where customer_id = p_from),
    'followups', (select coalesce(jsonb_agg(id), '[]') from public.followups where customer_id = p_from),
    'match_reviews', (select coalesce(jsonb_agg(id), '[]') from public.match_reviews where candidate_customer_id = p_from),
    'dismissals', (select coalesce(jsonb_agg(id), '[]') from public.task_dismissals where customer_id = p_from));

  perform set_config('app.trusted_write', 'on', true);
  update public.jubelio_contacts set customer_id = p_into where customer_id = p_from;
  update public.orders set customer_id = p_into where customer_id = p_from;
  update public.skin_analyses set customer_id = p_into where customer_id = p_from;
  update public.followups set customer_id = p_into where customer_id = p_from;
  update public.match_reviews set candidate_customer_id = p_into where candidate_customer_id = p_from;
  delete from public.task_dismissals d where d.customer_id = p_from
    and exists (select 1 from public.task_dismissals e where e.customer_id = p_into and e.kind = d.kind and e.ref = d.ref);
  update public.task_dismissals set customer_id = p_into where customer_id = p_from;

  -- the number moves along when `into` has none (one customer per valid number)
  if i.phone_normalized is null and f.phone_normalized is not null then
    update public.customers set phone_normalized = null, phone_status = 'missing' where id = p_from;
    update public.customers set phone_normalized = f.phone_normalized, phone_status = 'valid' where id = p_into;
  elsif i.phone_status <> 'valid' and f.phone_status = 'masked' then
    update public.customers set phone_status = 'masked' where id = p_into and phone_status = 'missing';
  end if;
  update public.customers set
    birth_date = coalesce(birth_date, f.birth_date), gender = coalesce(gender, f.gender), email = coalesce(email, f.email),
    address_text = coalesce(address_text, f.address_text), has_jubelio = has_jubelio or f.has_jubelio,
    has_linevu = has_linevu or f.has_linevu, do_not_contact = do_not_contact or f.do_not_contact,
    notes = nullif(concat_ws(E'\n', notes, f.notes), ''), first_seen_at = least(first_seen_at, f.first_seen_at)
  where id = p_into;

  insert into public.customer_merges (from_customer_id, into_customer_id, merged_by, snapshot)
  values (p_from, p_into, auth.uid(), jsonb_build_object('from', to_jsonb(f), 'into_before', to_jsonb(i), 'moved', moved))
  returning id into mid;
  delete from public.customers where id = p_from;
  return jsonb_build_object('merge_id', mid, 'into', p_into,
    'orders', jsonb_array_length(moved -> 'orders'), 'analyses', jsonb_array_length(moved -> 'analyses'),
    'contacts', jsonb_array_length(moved -> 'contacts'), 'followups', jsonb_array_length(moved -> 'followups'));
end $function$;

CREATE OR REPLACE FUNCTION public.unmerge_customers(p_merge_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m public.customer_merges; f public.customers; b public.customers; ids jsonb;
begin
  if not public.is_supervisor() then raise exception 'Hanya supervisor ke atas yang boleh membatalkan penggabungan' using errcode = '42501'; end if;
  select * into m from public.customer_merges where id = p_merge_id and undone_at is null for update;
  if m.id is null then raise exception 'Penggabungan tidak ditemukan atau sudah dibatalkan' using errcode = 'P0002'; end if;
  f := jsonb_populate_record(null::public.customers, m.snapshot -> 'from');
  b := jsonb_populate_record(null::public.customers, m.snapshot -> 'into_before');
  ids := m.snapshot -> 'moved';

  perform set_config('app.trusted_write', 'on', true);
  update public.customers set phone_normalized = b.phone_normalized, phone_status = b.phone_status, birth_date = b.birth_date,
    gender = b.gender, email = b.email, address_text = b.address_text, has_jubelio = b.has_jubelio, has_linevu = b.has_linevu,
    do_not_contact = b.do_not_contact, notes = b.notes, first_seen_at = b.first_seen_at
  where id = m.into_customer_id;
  insert into public.customers select f.*;

  update public.jubelio_contacts set customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'contacts'))::uuid);
  update public.orders set customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'orders'))::uuid);
  update public.skin_analyses set customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'analyses'))::uuid);
  update public.followups set customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'followups'))::uuid);
  update public.match_reviews set candidate_customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'match_reviews'))::uuid);
  update public.task_dismissals set customer_id = f.id where id in (select (jsonb_array_elements_text(ids -> 'dismissals'))::uuid);

  update public.customer_merges set undone_at = now() where id = m.id;
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'customer_unmerge', 'customer_merges', m.id::text, jsonb_build_object('from', f.id, 'into', m.into_customer_id));
  return f.id;
end $function$;

CREATE OR REPLACE FUNCTION public.erase_customer(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n_contacts int; n_orders int; n_analyses int;
begin
  if not public.is_super_admin() then raise exception 'Hanya super admin yang boleh menghapus data pelanggan' using errcode = '42501'; end if;
  if not exists (select 1 from public.customers where id = p_id) then raise exception 'Pelanggan tidak ditemukan' using errcode = 'P0002'; end if;
  select count(*) into n_analyses from public.skin_analyses where customer_id = p_id;
  insert into public.erased_contacts (jubelio_contact_id, erased_by)
  select jubelio_contact_id, auth.uid() from public.jubelio_contacts where customer_id = p_id
  on conflict do nothing;
  get diagnostics n_contacts = row_count;
  delete from public.jubelio_contacts where customer_id = p_id;
  update public.orders set customer_id = null where customer_id = p_id;
  get diagnostics n_orders = row_count;
  -- earlier audit rows about this customer (e.g. profile edits) may hold personal data
  delete from public.audit_logs where entity = 'customers' and entity_id = p_id::text;
  delete from public.customers where id = p_id; -- cascades: skin analyses/metrics/zones, follow-ups, match reviews
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'customer_erase', 'customers', p_id::text,
          jsonb_build_object('contacts', n_contacts, 'orders_anonymised', n_orders, 'analyses', n_analyses));
  return jsonb_build_object('contacts', n_contacts, 'orders_anonymised', n_orders, 'analyses', n_analyses);
end $function$;

CREATE OR REPLACE FUNCTION public.data_quality(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dev boolean := public.my_role() = 'developer';
  since timestamptz := now() - interval '90 days';
  out jsonb;
begin
  if public.my_role() not in ('supervisor', 'admin', 'super_admin', 'developer') then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  perform set_config('pg_trgm.similarity_threshold', '0.8', true); -- makes % selective for the duplicate check

  with st as (select distinct customer_id from public.store_customer_ids()),
  sc as (
    select c.*, (select max(o.ordered_at) from public.orders o where o.customer_id = c.id and o.status = 'COMPLETED') as last_order
    from public.customers c join st on st.customer_id = c.id
  ),
  person as (
    select sc.id, sc.display_name as name,
           case when dev then public.mask_phone(sc.phone_normalized) else sc.phone_normalized end as phone,
           sc.last_order, sc.birth_date, sc.gender, sc.phone_status
    from sc
  ),
  shared as (
    select jc.customer_id, count(*) as n, array_agg(jc.name order by jc.jubelio_contact_id) as names
    from public.jubelio_contacts jc where jc.customer_id is not null and jc.phone_status = 'valid'
    group by jc.customer_id having count(*) > 1
  ),
  -- same person twice: a store customer and another customer with a very similar name (≥ 6 letters),
  -- at least one of them without a valid number (typical: LineVu-only customer + Jubelio customer)
  dup as (
    -- trigram matching is case-insensitive already; comparing the bare column lets customers_name_trgm serve %
    select a.id as a_id, b.id as b_id, extensions.similarity(a.display_name, b.display_name) as sim
    from public.customers a join st on st.customer_id = a.id
    join public.customers b on b.id <> a.id and b.display_name operator(extensions.%) a.display_name
    where length(regexp_replace(a.display_name, '\W', '', 'g')) >= 6
      and (a.phone_status <> 'valid' or b.phone_status <> 'valid')
      and (a.id < b.id or not exists (select 1 from st s2 where s2.customer_id = b.id))
  ),
  pos as (
    select o.id, o.order_no, o.ordered_at, o.cashier, o.salesman_id, o.customer_id, o.grand_total
    from public.orders o where o.channel = 'pos' and o.ordered_at >= since
  ),
  list as (
    select 'no_birth_date' as k, jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'last_order', last_order) order by last_order desc nulls last) as items
    from (select * from person where birth_date is null order by last_order desc nulls last limit p_limit) x
    union all
    select 'no_gender', jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'last_order', last_order) order by last_order desc nulls last)
    from (select * from person where gender is null order by last_order desc nulls last limit p_limit) x
    union all
    select 'no_phone', jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'last_order', last_order) order by last_order desc nulls last)
    from (select * from person where phone_status <> 'valid' order by last_order desc nulls last limit p_limit) x
    union all
    select 'shared_phone', jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'contacts', s.names) order by s.n desc, p.name)
    from (select * from shared order by n desc limit p_limit) s join person p on p.id = s.customer_id
    union all
    select 'pos_no_customer', jsonb_agg(jsonb_build_object('order_no', order_no, 'ordered_at', ordered_at, 'cashier', cashier, 'total', grand_total) order by ordered_at desc)
    from (select * from pos where customer_id is null order by ordered_at desc limit p_limit) x
    union all
    select 'pos_no_salesman', jsonb_agg(jsonb_build_object('order_no', order_no, 'ordered_at', ordered_at, 'cashier', cashier, 'total', grand_total) order by ordered_at desc)
    from (select * from pos where salesman_id is null order by ordered_at desc limit p_limit) x
    union all
    select 'possible_duplicates', jsonb_agg(jsonb_build_object(
      'a', jsonb_build_object('id', a.id, 'name', a.display_name, 'phone', case when dev then public.mask_phone(a.phone_normalized) else a.phone_normalized end,
                              'has_jubelio', a.has_jubelio, 'has_linevu', a.has_linevu),
      'b', jsonb_build_object('id', b.id, 'name', b.display_name, 'phone', case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
                              'has_jubelio', b.has_jubelio, 'has_linevu', b.has_linevu),
      'similarity', round(d.sim::numeric, 2)) order by d.sim desc)
    from (select * from dup order by sim desc limit p_limit) d
    join public.customers a on a.id = d.a_id join public.customers b on b.id = d.b_id
    union all
    select 'salesman_unlinked', jsonb_agg(jsonb_build_object('salesman_id', salesman_id, 'name', name, 'last_seen_at', last_seen_at) order by name)
    from public.jubelio_salesmen where profile_id is null
  )
  select jsonb_build_object(
    'store_customers', (select count(*) from st),
    'counts', jsonb_build_object(
      'no_birth_date', (select count(*) from person where birth_date is null),
      'no_gender', (select count(*) from person where gender is null),
      'no_phone', (select count(*) from person where phone_status <> 'valid'),
      'shared_phone', (select count(*) from shared s join st on st.customer_id = s.customer_id),
      'pos_no_customer', (select count(*) from pos where customer_id is null),
      'pos_no_salesman', (select count(*) from pos where salesman_id is null),
      'pos_90d', (select count(*) from pos),
      'salesman_unlinked', (select count(*) from public.jubelio_salesmen where profile_id is null),
      'possible_duplicates', (select count(*) from dup)),
    'items', coalesce((select jsonb_object_agg(k, coalesce(items, '[]'::jsonb)) from list), '{}')
  ) into out;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.storage_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when public.my_role() in ('admin', 'super_admin', 'developer') then jsonb_build_object(
    'bytes', coalesce(sum((o.metadata ->> 'size')::bigint), 0),
    'photos', count(*),
    'analyses_with_photos', count(distinct split_part(o.name, '/', 1)),
    'analyses', (select count(*) from public.skin_analyses),
    'limit_bytes', 1073741824)
  end
  from storage.objects o where o.bucket_id = 'skin-photos'
$function$;

-- supervisors see sales on screen; downloading (log_sales_export) stays admin and up
CREATE OR REPLACE FUNCTION public.sales_export(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t0 timestamptz := (p_from::timestamp at time zone 'Asia/Jakarta');
  t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Jakarta');
  out jsonb;
begin
  if not public.is_supervisor() then raise exception 'Hanya supervisor ke atas yang boleh melihat data penjualan' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Periode tidak valid' using errcode = '22023'; end if;
  if p_to - p_from > 3660 then raise exception 'Periode maksimal 10 tahun' using errcode = '22023'; end if;

  with o as (
    select o.*, c.display_name, c.phone_normalized
    from public.orders o left join public.customers c on c.id = o.customer_id
    where o.channel = any (public.focus_channels()) and o.ordered_at >= t0 and o.ordered_at < t1
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'order_no', o.order_no, 'ordered_at', o.ordered_at, 'status', o.status, 'customer_id', o.customer_id,
        'customer', o.display_name, 'phone', o.phone_normalized, 'salesman', o.salesman_name, 'cashier', o.cashier,
        'payments', o.payment_methods, 'discount', o.discount_total, 'total', o.grand_total, 'points', o.points_gained,
        'items', (select coalesce(sum(i.qty), 0) from public.order_items i where i.order_id = o.id and not i.is_free_gift))
      order by o.ordered_at) from o), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'order_no', o.order_no, 'ordered_at', o.ordered_at, 'status', o.status, 'customer', o.display_name,
        'salesman', o.salesman_name, 'sku', i.sku, 'product', i.product_name, 'qty', i.qty, 'price', i.unit_price,
        'subtotal', i.qty * i.unit_price, 'free_gift', i.is_free_gift, 'promotion', i.promotion_name)
      order by o.ordered_at, i.unit_price desc) from o join public.order_items i on i.order_id = o.id), '[]')
  ) into out;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.store_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  today date := public.wib_today();
  m0 timestamptz := (date_trunc('month', today::timestamp) at time zone 'Asia/Jakarta');
  m1 timestamptz := (date_trunc('month', today::timestamp) - interval '1 month') at time zone 'Asia/Jakarta';
  out jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  with pos as (
    select * from public.orders where channel = 'pos' and status = 'COMPLETED'
  ), mem as (
    select customer_id, min(ordered_at) as since, count(*) as n from pos where customer_id is not null group by customer_id
  ), st as (select distinct customer_id from public.store_customer_ids())
  select jsonb_build_object(
    'customers', (select count(*) from st),
    'members', (select count(*) from mem),
    'new_members_month', (select count(*) from mem where since >= m0),
    'new_members_prev', (select count(*) from mem where since >= m1 and since < m0),
    'repeat_members', (select count(*) from mem where n >= 2),
    -- first purchase 60–425 days ago (12 months of cohorts that had 60 days to come back): back within 60 days?
    'returning', (select jsonb_build_object('cohort', count(*), 'returned', count(*) filter (where back.second_at <= m.since + interval '60 days'))
                  from mem m
                  left join lateral (select min(p.ordered_at) as second_at from pos p
                                     where p.customer_id = m.customer_id and p.ordered_at > m.since) back on true
                  where m.since <= now() - interval '60 days' and m.since > now() - interval '425 days'),
    'month', (select jsonb_build_object('orders', count(*), 'revenue', coalesce(sum(grand_total), 0),
                                        'customers', count(distinct customer_id)) from pos where ordered_at >= m0),
    'prev', (select jsonb_build_object('orders', count(*), 'revenue', coalesce(sum(grand_total), 0),
                                       'customers', count(distinct customer_id)) from pos where ordered_at >= m1 and ordered_at < m0),
    'without_phone', (select count(*) from st join public.customers c on c.id = st.customer_id where c.phone_status <> 'valid'),
    'without_birth_date', (select count(*) from st join public.customers c on c.id = st.customer_id where c.birth_date is null),
    'salesmen_month', coalesce((
      select jsonb_agg(jsonb_build_object('salesman_id', salesman_id, 'name', salesman_name, 'orders', n, 'revenue', revenue,
                                          'customers', customers) order by revenue desc)
      from (select salesman_id, max(salesman_name) as salesman_name, count(*) as n, sum(grand_total) as revenue,
                   count(distinct customer_id) as customers
            from pos where ordered_at >= m0 and salesman_id is not null group by salesman_id) t), '[]'),
    -- shown while the new month has no store transactions yet
    'salesmen_prev', coalesce((
      select jsonb_agg(jsonb_build_object('salesman_id', salesman_id, 'name', salesman_name, 'orders', n, 'revenue', revenue,
                                          'customers', customers) order by revenue desc)
      from (select salesman_id, max(salesman_name) as salesman_name, count(*) as n, sum(grand_total) as revenue,
                   count(distinct customer_id) as customers
            from pos where ordered_at >= m1 and ordered_at < m0 and salesman_id is not null group by salesman_id) t), '[]')
  ) into out;
  -- a BA sees only their own line in "Kinerja BA"
  if public.my_role() = 'ba' then
    out := out || jsonb_build_object(
      'salesmen_month', coalesce((select jsonb_agg(x) from jsonb_array_elements(out -> 'salesmen_month') x
                                  where (x ->> 'salesman_id')::bigint = (select s.salesman_id from public.jubelio_salesmen s where s.profile_id = auth.uid())), '[]'),
      'salesmen_prev', coalesce((select jsonb_agg(x) from jsonb_array_elements(out -> 'salesmen_prev') x
                                 where (x ->> 'salesman_id')::bigint = (select s.salesman_id from public.jubelio_salesmen s where s.profile_id = auth.uid())), '[]'));
  end if;
  return out;
end $function$;
