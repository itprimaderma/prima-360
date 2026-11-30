-- Sprint 1 (5): data-quality checks for store customers and POS transactions (admin, developer).
-- Jubelio stays the source of truth: every check says where to fix it (usually the contact in Jubelio POS).

create or replace function public.data_quality(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  dev boolean := public.my_role() = 'developer';
  since timestamptz := now() - interval '90 days';
  out jsonb;
begin
  if public.my_role() not in ('admin', 'developer') then raise exception 'Tidak berwenang' using errcode = '42501'; end if;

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
      'salesman_unlinked', (select count(*) from public.jubelio_salesmen where profile_id is null)),
    'items', coalesce((select jsonb_object_agg(k, coalesce(items, '[]'::jsonb)) from list), '{}')
  ) into out;
  return out;
end $$;

revoke all on function public.data_quality(int) from public, anon;
grant execute on function public.data_quality(int) to authenticated;
