-- LineVu import stage 5 (spec docs/fitur-linevu-import §6.4 "GET /analisis-kulit"): the skin analysis list, one row per
-- customer with the latest check (date, then time saved) and the number of checks. Search by name or phone, paged.
-- Unlinked checks are not listed here: they wait in Review. Everyone who may read customers may read it; phones are
-- masked for developers like everywhere else.
create or replace function public.skin_analysis_list(p_q text default null, p_limit int default 25, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (
    select nullif(btrim(coalesce(p_q, '')), '') as txt, regexp_replace(coalesce(p_q, ''), '\D', '', 'g') as d
  ), q2 as (
    -- "0812…" and "62812…" both search the stored "62812…" number from its "812…" part
    select txt, nullif(case when d ~ '^62' and length(d) >= 10 then substr(d, 3) when d ~ '^0' then substr(d, 2) else d end, '') as digits
    from q
  ), latest as (
    select distinct on (a.customer_id) a.customer_id, a.id, a.measured_at, a.skin_age, a.skin_type,
           count(*) over (partition by a.customer_id) as n
    from public.skin_analyses a
    where a.customer_id is not null
    order by a.customer_id, a.measured_at desc, a.created_at desc, a.id desc
  ), hits as (
    select l.*, c.display_name, c.phone_normalized, c.has_jubelio
    from latest l join public.customers c on c.id = l.customer_id cross join q2
    where public.can_read()
      and (q2.txt is null or c.display_name ilike '%' || q2.txt || '%'
           or (length(q2.digits) >= 3 and c.phone_normalized like '%' || q2.digits || '%'))
  )
  select jsonb_build_object(
    'total', (select count(*) from hits),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'customer_id', h.customer_id, 'display_name', h.display_name,
        'phone', case when public.my_role() = 'developer' then public.mask_phone(h.phone_normalized) else h.phone_normalized end,
        'has_jubelio', h.has_jubelio, 'latest_id', h.id, 'measured_at', h.measured_at, 'skin_age', h.skin_age,
        'skin_type', h.skin_type, 'checks', h.n) order by h.measured_at desc, h.id desc)
      from (select * from hits order by measured_at desc, id desc
            limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) h), '[]'::jsonb))
$$;
revoke all on function public.skin_analysis_list(text, int, int) from public, anon;
grant execute on function public.skin_analysis_list(text, int, int) to authenticated;
