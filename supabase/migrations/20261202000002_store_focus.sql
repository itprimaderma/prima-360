-- Sprint 1 (3): focus on "Pelanggan Toko" (Primaderma Center), where BAs and admins actually work.
--   store customer = bought at the POS, or a store category in Jubelio (Primaderma Center / HO / Event / Atopan),
--                    or has a LineVu skin check
--   member         = has a COMPLETED POS order; member since = first COMPLETED POS order (rules come later)
-- Marketplace buyers (90 % of customers, masked numbers) stay available but are no longer the default view.

/** Customers in the store segment (ids). Used by the list, the detail and the dashboard. */
create or replace function public.store_customer_ids() returns table (customer_id uuid)
language sql stable set search_path = '' as $$
  select o.customer_id from public.orders o where o.channel = 'pos' and o.customer_id is not null
  union
  select jc.customer_id from public.jubelio_contacts jc
  where jc.customer_id is not null and jc.category ~* '(primaderma center|pelanggan ho|pelanggan event|atopan)'
  union
  select c.id from public.customers c where c.has_linevu
$$;

drop function public.customer_search(text, text, text, boolean, text, numeric, numeric, date, date, text, int, int);

create or replace function public.customer_search(
  p_q text default null,
  p_segment text default 'store',   -- store | marketplace | all
  p_source text default null,       -- jubelio | linevu | both
  p_channel text default null,      -- shopee | tiktok | tokopedia | pos | other
  p_has_skin boolean default null,
  p_skin_type text default null,
  p_min_spend numeric default null,
  p_max_spend numeric default null,
  p_last_from date default null,
  p_last_to date default null,
  p_member boolean default null,
  p_salesman bigint default null,   -- BA who served the customer at the POS (Sprint 1 item 2)
  p_sort text default 'last_order', -- last_order | spend | name | last_skin | member_since
  p_limit int default 50,
  p_offset int default 0
) returns table (
  id uuid, display_name text, phone text, phone_status text, has_jubelio boolean, has_linevu boolean,
  order_count bigint, total_spend numeric, last_order_at timestamptz, channels text[], last_skin_at date,
  skin_type text, next_followup date, followup_overdue boolean, do_not_contact boolean,
  is_store boolean, member_since timestamptz, last_salesman text, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  term text := nullif(trim(coalesce(p_q, '')), '');
  dev boolean := public.my_role() = 'developer';
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  if digits like '0%' then digits := '62' || substr(digits, 2); end if;
  -- a query that is mostly digits searches phone numbers, otherwise names
  if term is not null and length(digits) >= 4 and length(digits) * 2 >= length(regexp_replace(term, '\s', '', 'g')) then
    term := null;
  else
    digits := null;
  end if;

  return query
  with st as (select distinct s.customer_id from public.store_customer_ids() s),
  o as (
    select x.customer_id,
           count(*) filter (where x.status = 'COMPLETED') as n,
           coalesce(sum(x.grand_total) filter (where x.status = 'COMPLETED'), 0) as spend,
           max(x.ordered_at) filter (where x.status = 'COMPLETED') as last_at,
           min(x.ordered_at) filter (where x.status = 'COMPLETED' and x.channel = 'pos') as member_at,
           array_agg(distinct x.channel) as chans,
           (array_agg(x.salesman_name order by x.ordered_at desc) filter (where x.salesman_name is not null))[1] as last_ba,
           bool_or(x.salesman_id = p_salesman) as served_by
    from public.orders x where x.customer_id is not null group by x.customer_id
  ), s as (
    select distinct on (a.customer_id) a.customer_id, a.measured_at, a.skin_type
    from public.skin_analyses a where a.customer_id is not null
    order by a.customer_id, a.measured_at desc
  ), f as (
    select fu.customer_id, min(fu.planned_date) as next_date
    from public.followups fu where fu.status = 'planned' group by fu.customer_id
  ), base as (
    select c.*, o.n, o.spend, o.last_at, o.member_at, o.chans, o.last_ba, s.measured_at as skin_at, s.skin_type as stype,
           f.next_date, (st.customer_id is not null) as in_store
    from public.customers c
    left join st on st.customer_id = c.id
    left join o on o.customer_id = c.id
    left join s on s.customer_id = c.id
    left join f on f.customer_id = c.id
    where (p_segment = 'all' or (p_segment = 'store') = (st.customer_id is not null))
      and (term is null or c.display_name ilike '%' || term || '%')
      and (digits is null or c.phone_normalized like '%' || digits || '%')
      and (p_source is null
           or (p_source = 'jubelio' and c.has_jubelio and not c.has_linevu)
           or (p_source = 'linevu' and c.has_linevu and not c.has_jubelio)
           or (p_source = 'both' and c.has_jubelio and c.has_linevu))
      and (p_channel is null or p_channel = any (o.chans))
      and (p_has_skin is null or (s.customer_id is not null) = p_has_skin)
      and (p_skin_type is null or s.skin_type = p_skin_type)
      and (p_min_spend is null or coalesce(o.spend, 0) >= p_min_spend)
      and (p_max_spend is null or coalesce(o.spend, 0) <= p_max_spend)
      and (p_last_from is null or o.last_at >= (p_last_from::timestamp at time zone 'Asia/Jakarta'))
      and (p_last_to is null or o.last_at < ((p_last_to + 1)::timestamp at time zone 'Asia/Jakarta'))
      and (p_member is null or (o.member_at is not null) = p_member)
      and (p_salesman is null or coalesce(o.served_by, false))
  )
  select b.id, b.display_name,
         case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
         b.phone_status, b.has_jubelio, b.has_linevu, coalesce(b.n, 0), coalesce(b.spend, 0), b.last_at,
         coalesce(b.chans, '{}'), b.skin_at, b.stype, b.next_date, b.next_date < public.wib_today(),
         b.do_not_contact, b.in_store, b.member_at, b.last_ba, count(*) over ()
  from base b
  order by
    case when p_sort = 'name' then lower(b.display_name) end asc,
    case when p_sort = 'spend' then coalesce(b.spend, 0) end desc,
    case when p_sort = 'last_skin' then b.skin_at end desc nulls last,
    case when p_sort = 'member_since' then b.member_at end desc nulls last,
    b.last_at desc nulls last, b.display_name
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $$;

/** §6.6 Ringkasan, extended with the store view: member since, POS stats, BAs who served, registration date. */
create or replace function public.customer_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  dev boolean := public.my_role() = 'developer';
  c public.customers;
  out jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  select * into c from public.customers where id = p_id;
  if c.id is null then return null; end if;

  select jsonb_build_object(
    'customer', jsonb_build_object(
      'id', c.id, 'display_name', c.display_name,
      'phone', case when dev then public.mask_phone(c.phone_normalized) else c.phone_normalized end,
      'phone_status', c.phone_status, 'email', case when dev then null else c.email end,
      'gender', c.gender, 'birth_date', c.birth_date,
      'address_text', case when dev then null else c.address_text end,
      'has_jubelio', c.has_jubelio, 'has_linevu', c.has_linevu, 'do_not_contact', c.do_not_contact,
      'notes', c.notes, 'first_seen_at', c.first_seen_at,
      'is_store', exists (select 1 from public.store_customer_ids() s where s.customer_id = c.id),
      'registered_at', (select min(jc.registered_at) from public.jubelio_contacts jc where jc.customer_id = c.id)),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('jubelio_contact_id', jc.jubelio_contact_id, 'name', jc.name,
               'category', jc.category, 'phone_status', jc.phone_status,
               'phone', case when dev or jc.phone_status <> 'valid' then null else jc.phone_normalized end)
             order by jc.jubelio_contact_id)
      from public.jubelio_contacts jc where jc.customer_id = c.id), '[]'),
    'stats', (
      select jsonb_build_object(
        'order_count', count(*) filter (where o.status = 'COMPLETED'),
        'all_orders', count(*),
        'total_spend', coalesce(sum(o.grand_total) filter (where o.status = 'COMPLETED'), 0),
        'first_order_at', min(o.ordered_at) filter (where o.status = 'COMPLETED'),
        'last_order_at', max(o.ordered_at) filter (where o.status = 'COMPLETED'),
        'member_since', min(o.ordered_at) filter (where o.status = 'COMPLETED' and o.channel = 'pos'),
        'pos_orders', count(*) filter (where o.status = 'COMPLETED' and o.channel = 'pos'),
        'pos_spend', coalesce(sum(o.grand_total) filter (where o.status = 'COMPLETED' and o.channel = 'pos'), 0))
      from public.orders o where o.customer_id = c.id),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object('channel', t.channel, 'orders', t.n, 'spend', t.spend) order by t.n desc)
      from (select o.channel, count(*) as n, sum(o.grand_total) as spend from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' group by o.channel) t), '[]'),
    'salesmen', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.salesman_name, 'orders', t.n, 'last_at', t.last_at) order by t.n desc, t.last_at desc)
      from (select o.salesman_name, count(*) as n, max(o.ordered_at) as last_at from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' and o.salesman_name is not null group by o.salesman_name) t), '[]')
  ) into out;
  return out;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Dashboard: add the store block (members, POS this month vs last month, average ticket, repeat, BAs).
-- The rest of dashboard_stats (20261201000001) is unchanged; the store block comes from its own function.
-- ---------------------------------------------------------------------------------------------
create or replace function public.store_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
            from pos where ordered_at >= m0 and salesman_id is not null group by salesman_id) t), '[]')
  ) into out;
  return out;
end $$;

revoke all on function public.store_customer_ids(), public.store_stats(),
  public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, int, int)
  from public, anon;
grant execute on function public.store_customer_ids(), public.store_stats(),
  public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, int, int)
  to authenticated;

/** Users page: completed POS orders and last service date per Jubelio salesman (aggregated here, not in the browser). */
create or replace function public.salesman_summary() returns table (salesman_id bigint, orders bigint, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.salesman_id, count(*), max(o.ordered_at) from public.orders o
  where public.can_read() and o.channel = 'pos' and o.status = 'COMPLETED' and o.salesman_id is not null
  group by o.salesman_id
$$;
revoke all on function public.salesman_summary() from public, anon;
grant execute on function public.salesman_summary() to authenticated;
