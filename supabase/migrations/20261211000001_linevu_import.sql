-- LineVu import per docs/fitur-linevu-import/SPEK-FITUR-IMPOR-LINEVU.md (stage 2: database).
--   * consent timestamp (§2, §6.3) and the BA-entered phone on each analysis
--   * range checks the server re-validates (§5); a second check on the same day is allowed (§8 warns, the PDF hash
--     still blocks re-imports)
--   * writes only through SECURITY DEFINER functions (no direct table writes from the browser, §9)
--   * save: phone-first customer linking, duplicate PDF → HTTP 409 with the old analysis id, photos must already be
--     in Storage (only the server function can put them there, stage 3)
--   * admin delete returning the photo paths to remove after the transaction (§7)
-- Per-zone values are no longer written (§7); existing zone rows stay untouched.

-- ---------------------------------------------------------------------------------------------
-- Columns and constraints
-- ---------------------------------------------------------------------------------------------
alter table public.skin_analyses
  add column consent_at timestamptz,
  add column phone_normalized text constraint skin_analyses_phone_format check (phone_normalized ~ '^62\d{8,12}$');
comment on column public.skin_analyses.consent_at is 'When the customer agreed to storing photos and results (UU PDP).';
comment on column public.skin_analyses.phone_normalized is 'Phone typed by the BA at import (62…), used to find the customer.';

update public.skin_analyses set consent_at = created_at where consent_confirmed and consent_at is null;

alter table public.skin_analyses
  drop constraint skin_analyses_verified_needs_consent,
  add constraint skin_analyses_verified_needs_consent
    check (status <> 'verified' or (consent_confirmed and consent_at is not null)),
  add constraint skin_analyses_measured_range check (measured_at >= date '2015-01-01'),
  add constraint skin_analyses_skin_age_range check (skin_age between 1 and 120);

alter table public.skin_metrics
  add constraint skin_metrics_avg_range check (avg_value between 0 and 999),
  add constraint skin_metrics_age_avg_range check (age_group_avg between 0 and 999);

drop index public.skin_analyses_customer_day;
create index skin_analyses_measured on public.skin_analyses (measured_at desc);

-- ---------------------------------------------------------------------------------------------
-- Writes only through the functions below (reads unchanged)
-- ---------------------------------------------------------------------------------------------
drop policy skin_analyses_insert on public.skin_analyses;
drop policy skin_analyses_update on public.skin_analyses;
drop policy skin_analyses_delete on public.skin_analyses;
drop policy skin_metrics_insert on public.skin_metrics;
drop policy skin_metrics_update on public.skin_metrics;
drop policy skin_metrics_delete on public.skin_metrics;
drop policy skin_metric_zones_insert on public.skin_metric_zones;
drop policy skin_metric_zones_update on public.skin_metric_zones;
drop policy skin_metric_zones_delete on public.skin_metric_zones;
revoke insert, update, delete on public.skin_analyses, public.skin_metrics, public.skin_metric_zones from authenticated;

-- ---------------------------------------------------------------------------------------------
-- Save a BA-verified analysis in one transaction. Called by the server function (netlify/functions/linevu-save)
-- with the BA's own session, after it has re-encoded and stored the 11 photos. p:
--   {id, file_hash (sha256 hex), consent_confirmed: true, phone_normalized (62…), customer_name,
--    link_mode: 'auto' | 'review',
--    measured_at, linevu_name, linevu_gender, linevu_birth_date, skin_age, redness_level, acne_level, skin_type,
--    moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level, dark_circle_level,
--    metrics: [11 × {metric, avg_value, age_group_avg, grade | level, photo_path: '<id>/<uuid>.webp'}]}
-- link_mode 'auto': the customer with this phone, or a new customer with it. 'review': the BA says the number belongs
-- to someone else (shared family number) → the analysis waits in the review queue.
-- Errors carry the field path in HINT. A known PDF raises SQLSTATE PT409 (PostgREST → HTTP 409), DETAIL = old id.
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_skin_analysis(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  aid uuid := (p ->> 'id')::uuid;
  hash text := p ->> 'file_hash';
  ph text := p ->> 'phone_normalized';
  mode text := coalesce(p ->> 'link_mode', 'auto');
  keys constant text[] := array['pores', 'wrinkles', 'hidden_wrinkles', 'pigmentation', 'melanin', 'red', 'brown',
                                'sebum', 'porphyrin', 'skin_tone', 'radiance'];
  m record;
  dup uuid;
  cid uuid;
  created boolean := false;
  bad text;
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;

  -- §5 contract (the server function checks the same rules first, with per-field messages)
  if coalesce((p ->> 'consent_confirmed')::boolean, false) is not true then
    raise exception 'Persetujuan pelanggan wajib dicentang' using errcode = '22023', hint = 'consent';
  end if;
  if aid is null then raise exception 'id wajib' using errcode = '22023', hint = 'id'; end if;
  if hash is null or hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Sidik PDF (SHA-256) tidak valid' using errcode = '22023', hint = 'file_hash';
  end if;
  if ph is null or ph !~ '^62\d{8,12}$' then raise exception 'Nomor HP tidak valid' using errcode = '22023', hint = 'phone'; end if;
  if mode not in ('auto', 'review') then raise exception 'Mode penautan tidak dikenal' using errcode = '22023', hint = 'link_mode'; end if;
  if (p ->> 'measured_at') is null or (p ->> 'measured_at')::date not between date '2015-01-01' and public.wib_today() then
    raise exception 'Tanggal pemeriksaan harus antara 2015-01-01 dan hari ini' using errcode = '22023', hint = 'measured_at';
  end if;
  if coalesce(length(trim(p ->> 'linevu_name')), 0) not between 1 and 150 then
    raise exception 'Nama wajib diisi (maks. 150 karakter)' using errcode = '22023', hint = 'linevu_name';
  end if;
  if coalesce(length(trim(p ->> 'customer_name')), 0) > 150 then
    raise exception 'Nama pelanggan maks. 150 karakter' using errcode = '22023', hint = 'customer_name';
  end if;
  if coalesce(p ->> 'linevu_gender', '') not in ('female', 'male') then
    raise exception 'Jenis kelamin wajib diisi' using errcode = '22023', hint = 'linevu_gender';
  end if;
  if (p ->> 'linevu_birth_date')::date >= (p ->> 'measured_at')::date then
    raise exception 'Tanggal lahir harus sebelum tanggal pemeriksaan' using errcode = '22023', hint = 'linevu_birth_date';
  end if;

  -- exactly the 11 metrics, each with a value, its scale and a photo stored for this analysis
  if jsonb_typeof(p -> 'metrics') is distinct from 'array'
     or (select array_agg(x ->> 'metric' order by x ->> 'metric') from jsonb_array_elements(p -> 'metrics') x)
        is distinct from (select array_agg(k order by k) from unnest(keys) k) then
    raise exception 'Harus berisi 11 metrik' using errcode = '22023', hint = 'metrics';
  end if;
  for m in select * from jsonb_to_recordset(p -> 'metrics')
             as x(metric text, avg_value int, age_group_avg int, grade text, level int, photo_path text) loop
    bad := case
      when m.avg_value is null or m.avg_value not between 0 and 999 then 'Rata-rata harus 0–999'
      when m.age_group_avg is not null and m.age_group_avg not between 0 and 999 then 'Rata-rata kelompok usia harus 0–999'
      when m.metric = 'sebum' and (m.level is null or m.level not between 1 and 5 or m.grade is not null) then 'Level sebum harus 1–5'
      when m.metric <> 'sebum' and (m.grade is null or m.grade not in ('good', 'normal', 'bad') or m.level is not null) then 'Status wajib dipilih'
      when m.photo_path is null or m.photo_path !~ ('^' || aid || '/[0-9a-f-]{36}\.webp$') then 'Foto wajib ada'
    end;
    if bad is not null then raise exception '%', bad using errcode = '22023', hint = 'metrics.' || m.metric; end if;
  end loop;
  -- photos are placed only by the server function (service role) after re-encoding; their presence proves it ran
  if (select count(*) from storage.objects o
      where o.bucket_id = 'skin-photos' and o.name in (select x ->> 'photo_path' from jsonb_array_elements(p -> 'metrics') x)) <> 11 then
    raise exception 'Foto belum tersimpan di server' using errcode = '22023', hint = 'photos';
  end if;

  -- §6.3.1 duplicate PDF
  select id into dup from public.skin_analyses where file_hash = hash;
  if dup is not null then
    raise exception 'Laporan PDF ini sudah pernah disimpan.' using errcode = 'PT409', detail = dup::text, hint = 'file_hash';
  end if;

  begin
    insert into public.skin_analyses (id, customer_id, measured_at, linevu_name, linevu_gender, linevu_birth_date, skin_age,
      redness_level, acne_level, skin_type, moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level,
      dark_circle_level, status, link_status, file_hash, consent_confirmed, consent_at, phone_normalized, uploaded_by, verified_by)
    select aid, null, r.measured_at, trim(r.linevu_name), r.linevu_gender, r.linevu_birth_date, r.skin_age,
      r.redness_level, r.acne_level, r.skin_type, r.moisture_total, r.moisture_t_zone, r.moisture_u_zone, r.skin_tone_level,
      r.dark_circle_level, 'verified', 'unlinked', hash, true, now(), ph, auth.uid(), auth.uid()
    from jsonb_to_record(p) as r(measured_at date, linevu_name text, linevu_gender text, linevu_birth_date date,
      skin_age smallint, redness_level smallint, acne_level smallint, skin_type text, moisture_total smallint,
      moisture_t_zone smallint, moisture_u_zone smallint, skin_tone_level smallint, dark_circle_level smallint);
  exception when unique_violation then
    select id into dup from public.skin_analyses where file_hash = hash;
    if dup is not null then
      raise exception 'Laporan PDF ini sudah pernah disimpan.' using errcode = 'PT409', detail = dup::text, hint = 'file_hash';
    end if;
    raise;
  end;

  insert into public.skin_metrics (analysis_id, metric, avg_value, age_group_avg, grade, level, photo_path)
  select aid, x.metric, x.avg_value, x.age_group_avg, x.grade, x.level, x.photo_path
  from jsonb_to_recordset(p -> 'metrics') as x(metric text, avg_value smallint, age_group_avg smallint,
                                                grade text, level smallint, photo_path text);

  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'skin_upload', 'skin_analyses', aid::text, jsonb_build_object('measured_at', p ->> 'measured_at'));

  -- §6.3.2 customer by phone; Jubelio data is never overwritten (_link_skin_analysis only fills empty fields)
  if mode = 'auto' then
    select id into cid from public.customers where phone_normalized = ph;
    if cid is not null then
      perform public._link_skin_analysis(aid, jsonb_build_object('mode', 'existing', 'customer_id', cid, 'reason', 'phone_exact', 'score', 1));
    else
      cid := public._link_skin_analysis(aid, jsonb_build_object('mode', 'new', 'phone_normalized', ph,
        'display_name', coalesce(nullif(trim(p ->> 'customer_name'), ''), trim(p ->> 'linevu_name'))));
      created := true;
    end if;
  end if;
  return jsonb_build_object('id', aid, 'customer_id', cid, 'customer_created', created);
end $$;

-- ---------------------------------------------------------------------------------------------
-- §6.4 delete (admin): removes the analysis and its rows; the customer stays. Returns the photo paths, which the
-- server function removes from Storage after this transaction succeeded (§7).
-- ---------------------------------------------------------------------------------------------
create or replace function public.delete_skin_analysis(p_id uuid) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
  paths text[];
begin
  if not public.is_admin() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  select customer_id into cid from public.skin_analyses where id = p_id for update;
  if not found then raise exception 'Analisis tidak ditemukan' using errcode = 'P0002'; end if;
  select coalesce(array_agg(photo_path) filter (where photo_path is not null), '{}') into paths
  from public.skin_metrics where analysis_id = p_id;
  delete from public.skin_analyses where id = p_id; -- cascades to metrics, zones, match reviews
  if cid is not null then
    update public.customers set has_linevu = exists (select 1 from public.skin_analyses where customer_id = cid) where id = cid;
  end if;
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'skin_delete', 'skin_analyses', p_id::text, jsonb_build_object('customer_id', cid, 'photos', cardinality(paths)));
  return paths;
end $$;

revoke all on function public.save_skin_analysis(jsonb), public.delete_skin_analysis(uuid) from public, anon;
grant execute on function public.save_skin_analysis(jsonb), public.delete_skin_analysis(uuid) to authenticated, service_role;
