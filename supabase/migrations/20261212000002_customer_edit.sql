-- Edit a customer on the profile (owner's decision, 10 Dec 2026): BA and up may change name, phone, gender, birth
-- date, email and address. Each changed field is remembered in customers.edited_fields and the Jubelio sync no longer
-- overwrites it (it still fills empty fields). Jubelio itself is not changed. Every edit is in the audit log (field
-- names only, no values). A phone already used by another customer is refused (the number is the merge key).

alter table public.customers add column edited_fields text[] not null default '{}';
comment on column public.customers.edited_fields is 'Fields edited in Prima 360; the Jubelio sync does not overwrite them.';

create or replace function public.update_customer_profile(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  old public.customers; nw public.customers; changed text[] := '{}'; f text; other record;
  allowed constant text[] := array['display_name', 'phone', 'gender', 'birth_date', 'email', 'address_text'];
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  select * into old from public.customers where id = p_id for update;
  if old.id is null then raise exception 'Pelanggan tidak ditemukan' using errcode = 'P0002'; end if;
  for f in select jsonb_object_keys(p) loop
    if not f = any (allowed) then raise exception 'Kolom % tidak bisa diubah', f using errcode = '22023', hint = f; end if;
  end loop;
  nw := old;

  if p ? 'display_name' then
    nw.display_name := btrim(coalesce(p ->> 'display_name', ''));
    if nw.display_name = '' or length(nw.display_name) > 150 then
      raise exception 'Nama wajib diisi (maks. 150 huruf)' using errcode = '22023', hint = 'display_name'; end if;
  end if;
  if p ? 'phone' then
    nw.phone_normalized := nullif(btrim(coalesce(p ->> 'phone', '')), '');
    if nw.phone_normalized is not null and nw.phone_normalized !~ '^62\d{8,12}$' then
      raise exception 'Nomor HP tidak valid' using errcode = '22023', hint = 'phone'; end if;
    if nw.phone_normalized is not null then
      select id, display_name into other from public.customers where phone_normalized = nw.phone_normalized and id <> p_id;
      if other.id is not null then
        raise exception 'Nomor ini sudah dipakai pelanggan %', other.display_name using errcode = '23505', hint = 'phone', detail = other.id::text;
      end if;
    end if;
    nw.phone_status := case when nw.phone_normalized is not null then 'valid' when old.phone_status = 'masked' then 'masked' else 'missing' end;
  end if;
  if p ? 'gender' then
    nw.gender := nullif(p ->> 'gender', '');
    if nw.gender is not null and nw.gender not in ('female', 'male') then
      raise exception 'Jenis kelamin tidak valid' using errcode = '22023', hint = 'gender'; end if;
  end if;
  if p ? 'birth_date' then
    begin nw.birth_date := nullif(p ->> 'birth_date', '')::date;
    exception when others then raise exception 'Tanggal lahir tidak valid' using errcode = '22023', hint = 'birth_date'; end;
    if nw.birth_date is not null and (nw.birth_date < date '1900-01-01' or nw.birth_date > public.wib_today()) then
      raise exception 'Tanggal lahir tidak valid' using errcode = '22023', hint = 'birth_date'; end if;
  end if;
  if p ? 'email' then
    nw.email := nullif(lower(btrim(coalesce(p ->> 'email', ''))), '');
    if nw.email is not null and (length(nw.email) > 200 or nw.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      raise exception 'Email tidak valid' using errcode = '22023', hint = 'email'; end if;
  end if;
  if p ? 'address_text' then
    nw.address_text := nullif(btrim(coalesce(p ->> 'address_text', '')), '');
    if length(nw.address_text) > 500 then raise exception 'Alamat maks. 500 huruf' using errcode = '22023', hint = 'address_text'; end if;
  end if;

  if nw.display_name is distinct from old.display_name then changed := array_append(changed, 'display_name'); end if;
  if nw.phone_normalized is distinct from old.phone_normalized then changed := array_append(changed, 'phone'); end if;
  if nw.gender is distinct from old.gender then changed := array_append(changed, 'gender'); end if;
  if nw.birth_date is distinct from old.birth_date then changed := array_append(changed, 'birth_date'); end if;
  if nw.email is distinct from old.email then changed := array_append(changed, 'email'); end if;
  if nw.address_text is distinct from old.address_text then changed := array_append(changed, 'address_text'); end if;
  if cardinality(changed) = 0 then return jsonb_build_object('changed', '[]'::jsonb); end if;

  perform set_config('app.trusted_write', 'on', true);
  update public.customers set display_name = nw.display_name, phone_normalized = nw.phone_normalized, phone_status = nw.phone_status,
    gender = nw.gender, birth_date = nw.birth_date, email = nw.email, address_text = nw.address_text,
    edited_fields = array(select distinct x from unnest(old.edited_fields || changed) x order by x)
  where id = p_id;
  perform set_config('app.trusted_write', 'off', true);
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'customer_edit', 'customers', p_id::text, jsonb_build_object('fields', to_jsonb(changed)));
  return jsonb_build_object('changed', to_jsonb(changed));
end $$;
revoke all on function public.update_customer_profile(uuid, jsonb) from public, anon;
grant execute on function public.update_customer_profile(uuid, jsonb) to authenticated;

-- Sync: edited fields stay (otherwise unchanged from 20261204000001_sprint3.sql)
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
      -- a contact merged into another customer (FR-M3) keeps that link; never re-create a customer for its number
      and (jc.customer_id is null
           or exists (select 1 from public.customers c2 where c2.id = jc.customer_id and c2.phone_normalized = jc.phone_normalized))
    order by jc.phone_normalized, jc.jubelio_contact_id desc
    on conflict (phone_normalized) where phone_normalized is not null do update
      -- fields edited in Prima 360 (customers.edited_fields) are never overwritten by Jubelio
      set display_name = case when 'display_name' = any (c.edited_fields) then c.display_name else excluded.display_name end,
          email = case when 'email' = any (c.edited_fields) then c.email else coalesce(excluded.email, c.email) end,
          address_text = case when 'address_text' = any (c.edited_fields) then c.address_text else coalesce(excluded.address_text, c.address_text) end,
          has_jubelio = true
      where (c.display_name, c.email, c.address_text, c.has_jubelio)
            is distinct from (case when 'display_name' = any (c.edited_fields) then c.display_name else excluded.display_name end,
                              case when 'email' = any (c.edited_fields) then c.email else coalesce(excluded.email, c.email) end,
                              case when 'address_text' = any (c.edited_fields) then c.address_text else coalesce(excluded.address_text, c.address_text) end, true)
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
  set display_name = case when 'display_name' = any (c.edited_fields) then c.display_name else jc.name end,
      email = case when 'email' = any (c.edited_fields) then c.email else jc.email end,
      address_text = case when 'address_text' = any (c.edited_fields) then c.address_text else jc.address_text end,
      phone_status = case when 'phone' = any (c.edited_fields) then c.phone_status else jc.phone_status end
  from public.jubelio_contacts jc
  where jc.jubelio_contact_id = any (ids) and jc.customer_id = c.id and jc.phone_status <> 'valid'
    and c.phone_normalized is null
    and (c.display_name, c.email, c.address_text, c.phone_status)
        is distinct from (case when 'display_name' = any (c.edited_fields) then c.display_name else jc.name end,
                          case when 'email' = any (c.edited_fields) then c.email else jc.email end,
                          case when 'address_text' = any (c.edited_fields) then c.address_text else jc.address_text end,
                          case when 'phone' = any (c.edited_fields) then c.phone_status else jc.phone_status end);

  -- orders follow their contact (covers orders synced before the contact, and re-linked contacts)
  update public.orders o set customer_id = jc.customer_id
  from public.jubelio_contacts jc
  where jc.jubelio_contact_id = any (ids) and o.jubelio_contact_id = jc.jubelio_contact_id
    and o.customer_id is distinct from jc.customer_id;
  get diagnostics n_orders = row_count;

  return jsonb_build_object('new', n_new, 'changed', n_changed,
                            'customers_new', n_cust_new + n_cust_masked, 'orders_relinked', n_orders);
end $$;

-- Sync details: edited birth date / gender stay (otherwise unchanged from 20261202000001_pos_data.sql)
create or replace function public.sync_contact_details(rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare n int; n_cust int;
begin
  update public.jubelio_contacts jc
  set registered_at = case when r.failed then jc.registered_at else r.registered_at end,
      birth_date = case when r.failed then jc.birth_date else r.birth_date end,
      gender = case when r.failed then jc.gender else r.gender end,
      is_loyalty_member = case when r.failed then jc.is_loyalty_member else r.is_loyalty_member end,
      details_synced_at = now()
  from jsonb_to_recordset(rows) as r(jubelio_contact_id bigint, registered_at timestamptz, birth_date date,
                                     gender text, is_loyalty_member boolean, failed boolean)
  where jc.jubelio_contact_id = r.jubelio_contact_id;
  get diagnostics n = row_count;

  update public.customers c
  set birth_date = case when 'birth_date' = any (c.edited_fields) then c.birth_date else coalesce(jc.birth_date, c.birth_date) end,
      gender = case when 'gender' = any (c.edited_fields) then c.gender else coalesce(jc.gender, c.gender) end
  from public.jubelio_contacts jc
  where jc.customer_id = c.id
    and jc.jubelio_contact_id in (select (x ->> 'jubelio_contact_id')::bigint from jsonb_array_elements(rows) x)
    and (jc.birth_date is not null or jc.gender is not null)
    and (c.birth_date, c.gender) is distinct from
        (case when 'birth_date' = any (c.edited_fields) then c.birth_date else coalesce(jc.birth_date, c.birth_date) end,
         case when 'gender' = any (c.edited_fields) then c.gender else coalesce(jc.gender, c.gender) end);
  get diagnostics n_cust = row_count;
  return jsonb_build_object('details', n, 'customers_updated', n_cust);
end $$;
