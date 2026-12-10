-- LineVu import stage 4 (spec docs/fitur-linevu-import §6.4 "cari-customer", §8): while the BA types the phone, show
-- whether it belongs to a known customer, with the dates of earlier checks (links to those results) so a same-day
-- check can be warned about. Exact match on the normalised number only; staff (BA and up) only.
create or replace function public.find_customer_by_phone(p_phone text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'display_name', c.display_name, 'phone_normalized', c.phone_normalized,
    'has_jubelio', c.has_jubelio, 'has_linevu', c.has_linevu, 'gender', c.gender, 'birth_date', c.birth_date,
    'analyses', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'measured_at', a.measured_at) order by a.measured_at desc, a.created_at desc)
      from public.skin_analyses a where a.customer_id = c.id), '[]'::jsonb))
  from public.customers c
  where public.is_staff() and p_phone ~ '^62\d{8,12}$' and c.phone_normalized = p_phone
$$;
revoke all on function public.find_customer_by_phone(text) from public, anon;
grant execute on function public.find_customer_by_phone(text) to authenticated;
