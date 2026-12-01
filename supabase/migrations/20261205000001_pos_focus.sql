-- Sprint 4: focus on the store (Jubelio POS). Online orders stay in the database but every screen and statistic
-- counts only the channels in focus_channels(); change that one function to show online channels again.
-- Also: "new customers who came back within 60 days" (store_stats), follow up H+7 for every purchase listing all
-- products of the purchase, and no double task for a new member who is also due for the after-purchase follow up.

create or replace function public.focus_channels() returns text[]
language sql immutable set search_path = '' as $$ select array['pos']::text[] $$;
comment on function public.focus_channels() is 'Channels shown in the app (Sprint 4: Jubelio POS only). Online data is kept.';
grant execute on function public.focus_channels() to authenticated, service_role;

/** 'A', 'A dan B', 'A, B dan C' (Indonesian list) */
create or replace function public.list_id(a text[]) returns text
language sql immutable set search_path = '' as $$
  select case when coalesce(cardinality(a), 0) = 0 then null
              when cardinality(a) = 1 then a[1]
              else array_to_string(a[1:cardinality(a) - 1], ', ') || ' dan ' || a[cardinality(a)] end
$$;
grant execute on function public.list_id(text[]) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.customer_rfm()
 RETURNS TABLE(customer_id uuid, last_at timestamp with time zone, first_at timestamp with time zone, orders_12m bigint, spend_12m numeric, segment text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with st as (select distinct s.customer_id from public.store_customer_ids() s),
  o as (
    select x.customer_id, max(x.ordered_at) as last_at, min(x.ordered_at) as first_at,
           count(*) filter (where x.ordered_at > now() - interval '12 months') as f12,
           coalesce(sum(x.grand_total) filter (where x.ordered_at > now() - interval '12 months'), 0) as m12
    from public.orders x join st on st.customer_id = x.customer_id
    where x.status = 'COMPLETED' and x.channel = any (public.focus_channels()) group by x.customer_id
  )
  select o.customer_id, o.last_at, o.first_at, o.f12, o.m12,
    case
      when o.last_at > now() - interval '60 days' then
        case when o.f12 >= 4 then 'loyal' when o.f12 >= 2 then 'potential'
             when o.first_at > now() - interval '60 days' then 'new' else 'potential' end
      when o.last_at > now() - interval '120 days' then 'at_risk'
      when o.last_at > now() - interval '240 days' then 'almost_lost'
      else 'inactive'
    end
  from o
$function$;

CREATE OR REPLACE FUNCTION public.customer_search(p_q text DEFAULT NULL::text, p_segment text DEFAULT 'store'::text, p_source text DEFAULT NULL::text, p_channel text DEFAULT NULL::text, p_has_skin boolean DEFAULT NULL::boolean, p_skin_type text DEFAULT NULL::text, p_min_spend numeric DEFAULT NULL::numeric, p_max_spend numeric DEFAULT NULL::numeric, p_last_from date DEFAULT NULL::date, p_last_to date DEFAULT NULL::date, p_member boolean DEFAULT NULL::boolean, p_salesman bigint DEFAULT NULL::bigint, p_rfm text DEFAULT NULL::text, p_sort text DEFAULT 'last_order'::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, display_name text, phone text, phone_status text, has_jubelio boolean, has_linevu boolean, order_count bigint, total_spend numeric, last_order_at timestamp with time zone, channels text[], last_skin_at date, skin_type text, next_followup date, followup_overdue boolean, do_not_contact boolean, is_store boolean, member_since timestamp with time zone, last_salesman text, rfm_segment text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  rfm as (select r.customer_id, r.segment from public.customer_rfm() r),
  o as (
    select x.customer_id,
           count(*) filter (where x.status = 'COMPLETED') as n,
           coalesce(sum(x.grand_total) filter (where x.status = 'COMPLETED'), 0) as spend,
           max(x.ordered_at) filter (where x.status = 'COMPLETED') as last_at,
           min(x.ordered_at) filter (where x.status = 'COMPLETED' and x.channel = 'pos') as member_at,
           array_agg(distinct x.channel) as chans,
           (array_agg(x.salesman_name order by x.ordered_at desc) filter (where x.salesman_name is not null))[1] as last_ba,
           bool_or(x.salesman_id = p_salesman) as served_by
    from public.orders x where x.customer_id is not null and x.channel = any (public.focus_channels()) group by x.customer_id
  ), s as (
    select distinct on (a.customer_id) a.customer_id, a.measured_at, a.skin_type
    from public.skin_analyses a where a.customer_id is not null
    order by a.customer_id, a.measured_at desc
  ), f as (
    select fu.customer_id, min(fu.planned_date) as next_date
    from public.followups fu where fu.status = 'planned' group by fu.customer_id
  ), base as (
    select c.*, o.n, o.spend, o.last_at, o.member_at, o.chans, o.last_ba, s.measured_at as skin_at, s.skin_type as stype,
           f.next_date, (st.customer_id is not null) as in_store, rfm.segment as rfm_seg
    from public.customers c
    left join st on st.customer_id = c.id
    left join rfm on rfm.customer_id = c.id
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
      and (p_rfm is null or rfm.segment = p_rfm)
  )
  select b.id, b.display_name,
         case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
         b.phone_status, b.has_jubelio, b.has_linevu, coalesce(b.n, 0), coalesce(b.spend, 0), b.last_at,
         coalesce(b.chans, '{}'), b.skin_at, b.stype, b.next_date, b.next_date < public.wib_today(),
         b.do_not_contact, b.in_store, b.member_at, b.last_ba, b.rfm_seg, count(*) over ()
  from base b
  order by
    case when p_sort = 'name' then lower(b.display_name) end asc,
    case when p_sort = 'spend' then coalesce(b.spend, 0) end desc,
    case when p_sort = 'last_skin' then b.skin_at end desc nulls last,
    case when p_sort = 'member_since' then b.member_at end desc nulls last,
    b.last_at desc nulls last, b.display_name
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $function$;

CREATE OR REPLACE FUNCTION public.customer_detail(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'registered_at', (select min(jc.registered_at) from public.jubelio_contacts jc where jc.customer_id = c.id),
      'rfm_segment', (select r.segment from public.customer_rfm() r where r.customer_id = c.id)),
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
      from public.orders o where o.customer_id = c.id and o.channel = any (public.focus_channels())),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object('channel', t.channel, 'orders', t.n, 'spend', t.spend) order by t.n desc)
      from (select o.channel, count(*) as n, sum(o.grand_total) as spend from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' and o.channel = any (public.focus_channels()) group by o.channel) t), '[]'),
    'salesmen', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.salesman_name, 'orders', t.n, 'last_at', t.last_at) order by t.n desc, t.last_at desc)
      from (select o.salesman_name, count(*) as n, max(o.ordered_at) as last_at from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' and o.salesman_name is not null group by o.salesman_name) t), '[]')
  ) into out;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.customer_timeline(p_id uuid, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(e order by (e ->> 'at')::timestamptz desc) from (
     select e from (
      select jsonb_build_object('type', 'order', 'at', o.ordered_at, 'id', o.id, 'channel', o.channel, 'status', o.status,
               'total', o.grand_total, 'order_no', o.order_no, 'salesman', o.salesman_name,
               'items', (select jsonb_agg(oi.product_name order by oi.unit_price desc) from public.order_items oi
                         where oi.order_id = o.id and not oi.is_free_gift)) as e
      from public.orders o where o.customer_id = p_id and o.channel = any (public.focus_channels())
      union all
      select jsonb_build_object('type', 'skin', 'at', (a.measured_at::timestamp at time zone 'Asia/Jakarta'), 'id', a.id,
               'skin_type', a.skin_type, 'skin_age', a.skin_age, 'moisture', a.moisture_total,
               'bad', (select jsonb_agg(m.metric) from public.skin_metrics m where m.analysis_id = a.id and m.grade = 'bad'))
      from public.skin_analyses a where a.customer_id = p_id
      union all
      select jsonb_build_object('type', 'followup', 'at', coalesce(f.closed_at, f.replied_at, f.sent_at, f.created_at), 'id', f.id,
               'status', f.status, 'kind', f.kind, 'planned_date', f.planned_date, 'product', coalesce(p.name, f.product_text),
               'outcome', f.outcome_note)
      from public.followups f left join public.products p on p.id = f.product_id where f.customer_id = p_id
     ) u(e)
     order by (e ->> 'at')::timestamptz desc   -- newest first, then cut
     limit p_limit
    ) t(e)), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.dashboard_stats(p_months integer DEFAULT 6, p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dev boolean := public.my_role() = 'developer';
  today date := public.wib_today();
  month_start timestamptz := (date_trunc('month', today::timestamp) at time zone 'Asia/Jakarta');
  out jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  with oc as (
    select customer_id, min(ordered_at) as first_at, count(*) as n
    from public.orders where status = 'COMPLETED' and customer_id is not null and channel = any (public.focus_channels()) group by customer_id
  ), fs as (
    select customer_id, min(measured_at) as first_check from public.skin_analyses where customer_id is not null group by customer_id
  ), la as (
    select distinct on (a.customer_id) a.id, a.customer_id, a.measured_at, a.skin_type
    from public.skin_analyses a where a.customer_id is not null order by a.customer_id, a.measured_at desc
  ), opp as (
    -- FR-D4: checked their skin X+ days ago and no (non-cancelled) order since the check
    select la.customer_id, la.measured_at, c.display_name, c.phone_normalized, c.do_not_contact
    from la join public.customers c on c.id = la.customer_id
    where la.measured_at <= today - p_days
      and not exists (select 1 from public.orders o where o.customer_id = la.customer_id and o.channel = any (public.focus_channels())
                      and o.status not in ('CANCELED', 'CANCELLED', 'RETURNED')
                      and (o.ordered_at at time zone 'Asia/Jakarta')::date >= la.measured_at)
  ), fu as (
    select f.id, f.customer_id, f.planned_date, f.product_text, p.name as product_name, c.display_name
    from public.followups f join public.customers c on c.id = f.customer_id left join public.products p on p.id = f.product_id
    where f.status = 'planned' and f.planned_date <= today
  )
  select jsonb_build_object(
    'customers', jsonb_build_object(
      'total', (select count(*) from public.customers),
      'linked', (select count(*) from public.customers where has_jubelio and has_linevu),
      'with_linevu', (select count(*) from public.customers where has_linevu),
      -- "new" = first completed order or first skin check this month (sync time says nothing about the customer)
      'new_this_month', (select count(*) from public.customers c
                         left join oc on oc.customer_id = c.id left join fs on fs.customer_id = c.id
                         where least(oc.first_at, (fs.first_check::timestamp at time zone 'Asia/Jakarta')) >= month_start)),
    'sales', coalesce((
      select jsonb_agg(jsonb_build_object('month', m, 'channel', channel, 'orders', n, 'revenue', revenue) order by m, channel)
      from (select to_char(date_trunc('month', ordered_at at time zone 'Asia/Jakarta'), 'YYYY-MM') as m, channel,
                   count(*) as n, sum(grand_total) as revenue
            from public.orders
            where status = 'COMPLETED' and channel = any (public.focus_channels())
              and ordered_at >= (date_trunc('month', today::timestamp) - make_interval(months => greatest(p_months, 1) - 1)) at time zone 'Asia/Jakarta'
            group by 1, 2) s), '[]'),
    'repeat', (select jsonb_build_object('buyers', count(*), 'repeat_buyers', count(*) filter (where n >= 2)) from oc),
    'skin_types', coalesce((select jsonb_object_agg(coalesce(skin_type, 'unknown'), n)
                            from (select skin_type, count(*) as n from la group by skin_type) t), '{}'),
    'problems', coalesce((
      select jsonb_agg(jsonb_build_object('metric', metric, 'bad', bad, 'normal', normal) order by bad desc, normal desc)
      from (select m.metric, count(*) filter (where m.grade = 'bad') as bad, count(*) filter (where m.grade = 'normal') as normal
            from la join public.skin_metrics m on m.analysis_id = la.id where m.grade is not null group by m.metric) p), '[]'),
    'opportunities', jsonb_build_object(
      'days', p_days,
      'count', (select count(*) from opp),
      'items', coalesce((select jsonb_agg(jsonb_build_object('customer_id', customer_id, 'name', display_name,
                           'phone', case when dev then public.mask_phone(phone_normalized) else phone_normalized end,
                           'measured_at', measured_at, 'do_not_contact', do_not_contact) order by measured_at desc)
                         from (select * from opp order by measured_at desc limit 20) x), '[]')),
    'followups', jsonb_build_object(
      'today', (select count(*) from fu where planned_date = today),
      'overdue', (select count(*) from fu where planned_date < today),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'customer_id', customer_id, 'name', display_name,
                           'planned_date', planned_date, 'product', coalesce(product_name, product_text)) order by planned_date)
                         from (select * from fu order by planned_date limit 20) x), '[]')),
    'review_queue', (select count(*) from public.skin_analyses where link_status = 'unlinked')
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
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.tasks_today(p_mine boolean DEFAULT false, p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  dev boolean := public.my_role() = 'developer';
  me uuid := auth.uid();
  my_salesman bigint := (select s.salesman_id from public.jubelio_salesmen s where s.profile_id = auth.uid());
  today date := public.wib_today();
  out jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;

  with st as (select distinct customer_id from public.store_customer_ids()),
  scope as (
    select st.customer_id from st
    where not p_mine or my_salesman is null
       or exists (select 1 from public.orders o where o.customer_id = st.customer_id and o.salesman_id = my_salesman)
  ),
  cust as (
    select c.id, c.display_name, c.do_not_contact,
           case when dev then public.mask_phone(c.phone_normalized) else c.phone_normalized end as phone, c.birth_date
    from public.customers c join scope on scope.customer_id = c.id
  ),
  dismissed as (select customer_id, kind, ref from public.task_dismissals),
  -- follow-ups due (mine = created by me)
  due as (
    select f.id, f.customer_id, c.display_name as name, f.planned_date, coalesce(p.name, f.product_text) as product, f.kind
    from public.followups f join public.customers c on c.id = f.customer_id left join public.products p on p.id = f.product_id
    where f.status = 'planned' and f.planned_date <= today and (not p_mine or f.created_by = me)
  ),
  -- birthdays in the next 7 days (this year's date, wrapping over new year)
  bday as (
    select c.*, make_date(extract(year from today)::int + case when to_char(c.birth_date, 'MMDD') < to_char(today, 'MMDD') then 1 else 0 end,
                          extract(month from c.birth_date)::int,
                          least(extract(day from c.birth_date)::int, case when extract(month from c.birth_date) = 2 then 28 else 31 end)) as next_bday
    from cust c where c.birth_date is not null
  ),
  birthdays as (
    select b.id as customer_id, b.display_name as name, b.phone, b.birth_date, b.next_bday, b.do_not_contact,
           (b.next_bday - today) as days_until, extract(year from age(b.next_bday, b.birth_date))::int as turning
    from bday b
    where b.next_bday between today and today + 6
      and not exists (select 1 from dismissed d where d.customer_id = b.id and d.kind = 'birthday' and d.ref = extract(year from b.next_bday)::text)
      and not exists (select 1 from public.followups f where f.customer_id = b.id and f.kind = 'birthday'
                      and f.created_at > (b.next_bday - 30)::timestamp)
  ),
  -- new members (first POS purchase in the last p_days) nobody has greeted yet
  mem as (
    select o.customer_id, min(o.ordered_at) as since from public.orders o
    where o.channel = 'pos' and o.status = 'COMPLETED' and o.customer_id is not null group by o.customer_id
  ),
  new_members as (
    select c.id as customer_id, c.display_name as name, c.phone, m.since, c.do_not_contact,
           (select oi.product_name from public.orders o join public.order_items oi on oi.order_id = o.id
            where o.customer_id = c.id and o.channel = 'pos' and not oi.is_free_gift order by o.ordered_at, oi.unit_price desc limit 1) as product
    from mem m join cust c on c.id = m.customer_id
    where m.since >= (today - p_days)::timestamp at time zone 'Asia/Jakarta'
      and not exists (select 1 from public.followups f where f.customer_id = c.id and f.created_at >= m.since)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'new_member')
  ),
  -- rule-based suggestions: purchases whose follow-up day fell in the last 7 days
  rule_hits as (
    select distinct on (r.id, o.id) r.id as rule_id, r.name as rule_name, r.template_id, o.id as order_id, o.ordered_at,
           c.id as customer_id, c.display_name as name, c.phone, c.do_not_contact,
           coalesce(r.product_id, oi.product_id) as product_id,
           -- a rule for one product names that product; otherwise every product of the purchase ("A, B dan C")
           coalesce(rp.name, public.list_id(array(
             select x.product_name from (select distinct on (i2.product_name) i2.product_name, i2.unit_price from public.order_items i2
                                         where i2.order_id = o.id and not i2.is_free_gift order by i2.product_name, i2.unit_price desc) x
             order by x.unit_price desc, x.product_name))) as product
    from public.followup_rules r
    join public.orders o on o.channel = 'pos' and o.status = 'COMPLETED'
      and (o.ordered_at at time zone 'Asia/Jakarta')::date + r.days_after between today - 6 and today
    join cust c on c.id = o.customer_id
    join public.order_items oi on oi.order_id = o.id and not oi.is_free_gift and (r.product_id is null or oi.product_id = r.product_id)
    left join public.products rp on rp.id = r.product_id
    where r.is_active
      and not exists (select 1 from public.followups f where f.followup_rule_id = r.id and f.source_order_id = o.id)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'rule' and d.ref = r.id || ':' || o.id)
      -- a newer purchase already supersedes an older one for the same rule
      and not exists (select 1 from public.orders o2 where o2.customer_id = o.customer_id and o2.channel = 'pos'
                      and o2.status = 'COMPLETED' and o2.ordered_at > o.ordered_at)
    order by r.id, o.id, oi.unit_price desc
  ),
  -- skin checked ≥ p_days ago, no order since, no follow-up since
  la as (
    select distinct on (a.customer_id) a.id, a.customer_id, a.measured_at from public.skin_analyses a
    where a.customer_id is not null order by a.customer_id, a.measured_at desc
  ),
  opp as (
    select c.id as customer_id, c.display_name as name, c.phone, la.measured_at, la.id as analysis_id, c.do_not_contact
    from la join cust c on c.id = la.customer_id
    where la.measured_at <= today - p_days
      and not exists (select 1 from public.orders o where o.customer_id = c.id and o.status not in ('CANCELED', 'CANCELLED', 'RETURNED')
                      and (o.ordered_at at time zone 'Asia/Jakarta')::date >= la.measured_at)
      and not exists (select 1 from public.followups f where f.customer_id = c.id and f.created_at::date >= la.measured_at)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'opportunity' and d.ref = la.id::text)
  ),
  -- at risk (RFM), most valuable first; one suggestion per customer per month
  risk as (
    select c.id as customer_id, c.display_name as name, c.phone, r.last_at, r.spend_12m, c.do_not_contact
    from public.customer_rfm() r join cust c on c.id = r.customer_id
    where r.segment = 'at_risk'
      and not exists (select 1 from public.followups f where f.customer_id = c.id and f.created_at > now() - interval '30 days')
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'at_risk' and d.ref = to_char(today, 'YYYY-MM'))
  )
  select jsonb_build_object(
    'mine', p_mine, 'linked_salesman', my_salesman is not null,
    'due', coalesce((select jsonb_agg(to_jsonb(x) order by x.planned_date) from (select * from due order by planned_date limit 50) x), '[]'),
    'birthdays', coalesce((select jsonb_agg(to_jsonb(x) order by x.days_until, x.name) from birthdays x), '[]'),
    -- a new member who is already due for the after-purchase follow up gets that one task only
    'new_members', coalesce((select jsonb_agg(to_jsonb(x) order by x.since desc) from (select * from new_members n
                    where not exists (select 1 from rule_hits h where h.customer_id = n.customer_id) order by since desc limit 50) x), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordered_at) from (select * from rule_hits order by ordered_at limit 50) x), '[]'),
    'opportunities', coalesce((select jsonb_agg(to_jsonb(x) order by x.measured_at desc) from (select * from opp order by measured_at desc limit 50) x), '[]'),
    'at_risk', coalesce((select jsonb_agg(to_jsonb(x) order by x.spend_12m desc) from (select * from risk order by spend_12m desc limit 20) x), '[]')
  ) into out;
  return out;
end $function$;

-- H+7 after every store purchase (owner's decision, 1 Dec 2026); only when the seeded default was never changed
update public.followup_rules set days_after = 7 where name = 'Tanya kabar setelah belanja' and days_after = 14;
