-- Sprint 4: sales export to Excel (admin only). Store transactions (focus_channels) between two WIB dates, with
-- their items; every export is written to the audit log. The workbook itself is built in the browser.
create or replace function public.sales_export(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t0 timestamptz := (p_from::timestamp at time zone 'Asia/Jakarta');
  t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Jakarta');
  out jsonb;
begin
  if not public.is_admin() then raise exception 'Hanya admin yang boleh mengekspor data penjualan' using errcode = '42501'; end if;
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
end $$;

/** Called by the page after the file was built, so the audit row says how many transactions were exported. */
create or replace function public.log_sales_export(p_from date, p_to date, p_orders int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin yang boleh mengekspor data penjualan' using errcode = '42501'; end if;
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'export', 'orders', null, jsonb_build_object('from', p_from, 'to', p_to, 'orders', p_orders));
end $$;

revoke all on function public.sales_export(date, date), public.log_sales_export(date, date, int) from public, anon;
grant execute on function public.sales_export(date, date), public.log_sales_export(date, date, int) to authenticated;
