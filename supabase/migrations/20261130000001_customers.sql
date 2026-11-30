-- M4: customer list (FR-C1/C2) and 360° detail (§6.6). Both functions run as owner so developers (who may not
-- read `customers` directly) get the same rows with phone numbers partially hidden (FR-C2), gated by can_read().
-- "Belanja" counts only COMPLETED orders (FR-D2 decision, 26 Nov 2026).

create or replace function public.wib_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Jakarta')::date $$;

create or replace function public.customer_search(
  p_q text default null,
  p_source text default null,       -- 'jubelio' | 'linevu' | 'both'
  p_channel text default null,      -- shopee | tiktok | tokopedia | pos | other
  p_has_skin boolean default null,
  p_skin_type text default null,
  p_min_spend numeric default null,
  p_max_spend numeric default null,
  p_last_from date default null,
  p_last_to date default null,
  p_sort text default 'last_order', -- last_order | spend | name | last_skin
  p_limit int default 50,
  p_offset int default 0
) returns table (
  id uuid, display_name text, phone text, phone_status text, has_jubelio boolean, has_linevu boolean,
  order_count bigint, total_spend numeric, last_order_at timestamptz, channels text[], last_skin_at date,
  skin_type text, next_followup date, followup_overdue boolean, do_not_contact boolean, total_count bigint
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
  with o as (
    select x.customer_id,
           count(*) filter (where x.status = 'COMPLETED') as n,
           coalesce(sum(x.grand_total) filter (where x.status = 'COMPLETED'), 0) as spend,
           max(x.ordered_at) filter (where x.status = 'COMPLETED') as last_at,
           array_agg(distinct x.channel) as chans
    from public.orders x where x.customer_id is not null group by x.customer_id
  ), s as (
    select distinct on (a.customer_id) a.customer_id, a.measured_at, a.skin_type
    from public.skin_analyses a where a.customer_id is not null
    order by a.customer_id, a.measured_at desc
  ), f as (
    select fu.customer_id, min(fu.planned_date) as next_date
    from public.followups fu where fu.status = 'planned' group by fu.customer_id
  ), base as (
    select c.*, o.n, o.spend, o.last_at, o.chans, s.measured_at as skin_at, s.skin_type as stype, f.next_date
    from public.customers c
    left join o on o.customer_id = c.id
    left join s on s.customer_id = c.id
    left join f on f.customer_id = c.id
    where (term is null or c.display_name ilike '%' || term || '%')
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
  )
  select b.id, b.display_name,
         case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
         b.phone_status, b.has_jubelio, b.has_linevu, coalesce(b.n, 0), coalesce(b.spend, 0), b.last_at,
         coalesce(b.chans, '{}'), b.skin_at, b.stype, b.next_date, b.next_date < public.wib_today(),
         b.do_not_contact, count(*) over ()
  from base b
  order by
    case when p_sort = 'name' then lower(b.display_name) end asc,
    case when p_sort = 'spend' then coalesce(b.spend, 0) end desc,
    case when p_sort = 'last_skin' then b.skin_at end desc nulls last,
    b.last_at desc nulls last, b.display_name
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $$;

/** §6.6 Ringkasan: identity, Jubelio contacts, purchase stats per channel. Orders/skin/follow-ups are read directly. */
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
      'notes', c.notes, 'first_seen_at', c.first_seen_at),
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
        'last_order_at', max(o.ordered_at) filter (where o.status = 'COMPLETED'))
      from public.orders o where o.customer_id = c.id),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object('channel', t.channel, 'orders', t.n, 'spend', t.spend) order by t.n desc)
      from (select o.channel, count(*) as n, sum(o.grand_total) as spend from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' group by o.channel) t), '[]')
  ) into out;
  return out;
end $$;

revoke all on function public.customer_search(text, text, text, boolean, text, numeric, numeric, date, date, text, int, int),
  public.customer_detail(uuid), public.wib_today() from public, anon;
grant execute on function public.customer_search(text, text, text, boolean, text, numeric, numeric, date, date, text, int, int),
  public.customer_detail(uuid), public.wib_today() to authenticated;
