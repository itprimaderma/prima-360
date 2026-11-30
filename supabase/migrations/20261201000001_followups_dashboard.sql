-- M5: follow-ups via WhatsApp (§6.8), WA templates, dashboard (§6.7), storage page and erasure (FR-X2/X3).

-- ---------------------------------------------------------------------------------------------
-- Follow-ups (FR-F1…F6)
-- ---------------------------------------------------------------------------------------------
alter table public.followups add column note text, add column replied_at timestamptz, add column closed_at timestamptz;
create index followups_created_by on public.followups (created_by);

/**
 * FR-F4: status flow planned → sent → replied → bought / cancelled, stamped with who and when.
 * FR-F6: nothing is marked sent for a customer flagged "jangan dihubungi".
 */
create or replace function public.followups_stamp() returns trigger
language plpgsql set search_path = '' as $$
declare allowed text[];
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if new.status <> 'planned' then raise exception 'Follow up baru harus berstatus direncanakan' using errcode = '22023'; end if;
  elsif new.status is distinct from old.status and not public.is_admin() then
    allowed := case old.status
      when 'planned' then array['sent', 'cancelled']
      when 'sent' then array['replied', 'bought', 'cancelled']
      when 'replied' then array['bought', 'cancelled']
      else array[]::text[] end;
    if not new.status = any (allowed) then
      raise exception 'Status tidak bisa diubah dari % ke %', old.status, new.status using errcode = '22023';
    end if;
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'sent' then
      if exists (select 1 from public.customers c where c.id = new.customer_id and c.do_not_contact) then
        raise exception 'Pelanggan ini ditandai jangan dihubungi' using errcode = '22023';
      end if;
      new.sent_at := coalesce(new.sent_at, now());
    end if;
    if new.status = 'replied' then new.replied_at := coalesce(new.replied_at, now()); end if;
    if new.status in ('bought', 'cancelled') then new.closed_at := coalesce(new.closed_at, now()); end if;
  end if;
  return new;
end $$;
create trigger followups_stamp before insert or update on public.followups
  for each row execute function public.followups_stamp();

/** Who changed a follow-up's status and when (no message text, so erasure leaves no personal data behind). */
create or replace function public.audit_followup_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'followup_status', 'followups', new.id::text,
          jsonb_build_object('from', old.status, 'to', new.status, 'customer_id', new.customer_id));
  return new;
end $$;
create trigger audit_followups after update on public.followups
  for each row when (old.status is distinct from new.status) execute function public.audit_followup_status();

-- FR-F2: starter templates (drafts; the admin edits them on the Template WA page)
insert into public.message_templates (name, body)
select v.name, v.body from (values
  ('Rekomendasi setelah cek kulit',
   'Halo Kak {nama}, terima kasih sudah cek kulit di Primaderma Center pada {tanggal_cek}. Dari hasilnya, {ringkasan_kulit}. Untuk perawatan di rumah, kami sarankan {produk}. Kalau ada pertanyaan soal cara pakainya, balas pesan ini saja ya, Kak. 🙏'),
  ('Tanya kabar setelah pemakaian',
   'Halo Kak {nama}, bagaimana kondisi kulitnya setelah memakai {produk}? Kalau ada keluhan atau pertanyaan, ceritakan saja ke kami ya, Kak. Terima kasih 😊'),
  ('Pengingat produk hampir habis',
   'Halo Kak {nama}, semoga {produk} cocok di kulit Kakak. Biasanya produknya mulai habis sekitar sekarang. Kalau mau restock, kami bisa bantu siapkan ya, Kak.'),
  ('Ajakan cek kulit ulang',
   'Halo Kak {nama}, sudah cukup lama sejak cek kulit terakhir Kakak pada {tanggal_cek}. Yuk cek ulang di Primaderma Center untuk melihat perkembangannya. Kabari kami jadwal yang nyaman ya, Kak.')
) as v(name, body)
where not exists (select 1 from public.message_templates t where t.name = v.name);

-- ---------------------------------------------------------------------------------------------
-- FR-X3: erase a customer on request. The person's Jubelio contact ids are remembered (ids only) so the
-- daily sync does not import them again; their orders stay as anonymous sales records.
-- ---------------------------------------------------------------------------------------------
create table public.erased_contacts (
  jubelio_contact_id bigint primary key,
  erased_at timestamptz not null default now(),
  erased_by uuid
);
alter table public.erased_contacts enable row level security; -- no policies: definer functions only
grant all on public.erased_contacts to service_role;

-- the old delete audit copied the whole row (name, phone) into audit_logs; erasure must not keep it
drop trigger audit_customers_delete on public.customers;
create or replace function public.audit_customer_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'delete', 'customers', old.id::text,
          jsonb_build_object('has_jubelio', old.has_jubelio, 'has_linevu', old.has_linevu));
  return old;
end $$;
create trigger audit_customers_delete after delete on public.customers
  for each row execute function public.audit_customer_delete();

/** Admin only. The caller removes the photos from storage first (paths from skin_metrics). */
create or replace function public.erase_customer(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n_contacts int; n_orders int; n_analyses int;
begin
  if not public.is_admin() then raise exception 'Hanya admin yang boleh menghapus data pelanggan' using errcode = '42501'; end if;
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
end $$;

-- sync: same function as in 20261127000002, plus the erased_contacts filter on import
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
    -- FR-X3: people whose data was erased on request are never imported again
    where not exists (select 1 from public.erased_contacts e where e.jubelio_contact_id = r.jubelio_contact_id)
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
-- FR-X2: storage page (admin, developer)
-- ---------------------------------------------------------------------------------------------
create or replace function public.storage_stats() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.my_role() in ('admin', 'developer') then jsonb_build_object(
    'bytes', coalesce(sum((o.metadata ->> 'size')::bigint), 0),
    'photos', count(*),
    'analyses_with_photos', count(distinct split_part(o.name, '/', 1)),
    'analyses', (select count(*) from public.skin_analyses),
    'limit_bytes', 1073741824)
  end
  from storage.objects o where o.bucket_id = 'skin-photos'
$$;

-- ---------------------------------------------------------------------------------------------
-- §6.7 dashboard. Sales = COMPLETED orders (FR-D2); months and "today" in WIB.
-- ---------------------------------------------------------------------------------------------
create or replace function public.dashboard_stats(p_months int default 6, p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  dev boolean := public.my_role() = 'developer';
  today date := public.wib_today();
  month_start timestamptz := (date_trunc('month', today::timestamp) at time zone 'Asia/Jakarta');
  out jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  with oc as (
    select customer_id, min(ordered_at) as first_at, count(*) as n
    from public.orders where status = 'COMPLETED' and customer_id is not null group by customer_id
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
      and not exists (select 1 from public.orders o where o.customer_id = la.customer_id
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
            where status = 'COMPLETED'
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
end $$;

revoke all on function public.erase_customer(uuid), public.storage_stats(), public.dashboard_stats(int, int),
  public.followups_stamp(), public.audit_followup_status(), public.audit_customer_delete() from public, anon;
grant execute on function public.erase_customer(uuid), public.storage_stats(), public.dashboard_stats(int, int) to authenticated;
