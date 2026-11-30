-- M3: LineVu upload, verification and linking (PRD §6.3, §6.4).
-- The browser parses the PDF and uploads the photos; these functions store the verified result atomically and
-- link it to a customer. Every link decision is a match_reviews row + audit log entry (FR-M4).

-- Trusted server functions may fill LineVu-only fields (gender, birth date, has_linevu) on any customer,
-- even when the caller is a BA; customers_guard otherwise limits BA to notes / do_not_contact.
-- The flag is a transaction-local setting that PostgREST clients cannot set themselves.
create or replace function public.customers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.is_admin() or (select auth.role()) = 'service_role'
     or current_setting('app.trusted_write', true) = 'on' then return new; end if;
  if (to_jsonb(new) - '{notes,do_not_contact,updated_at}'::text[])
     is distinct from (to_jsonb(old) - '{notes,do_not_contact,updated_at}'::text[]) then
    raise exception 'Hanya catatan dan penanda jangan-dihubungi yang boleh diubah' using errcode = '42501';
  end if;
  return new;
end $$;

-- link decisions made without a suggested candidate
alter table public.match_reviews drop constraint match_reviews_reason_check;
alter table public.match_reviews add constraint match_reviews_reason_check
  check (reason in ('phone_exact', 'name_similar', 'phone_tail', 'manual_search', 'new_customer'));
create index match_reviews_analysis on public.match_reviews (analysis_id);

-- ---------------------------------------------------------------------------------------------
-- FR-M1/M2: candidate customers for a LineVu name (+ optional phone typed by the BA).
--   strong = same valid number and name similarity ≥ 0.5
--   check  = same valid number, different name (shared family number, R8)
--   weak   = similar name only, or marketplace buyer whose masked number ends in the same 2 digits + similar name
-- Runs with the caller's rights (RLS): developers, who cannot read customers, get nothing.
-- ---------------------------------------------------------------------------------------------
create or replace function public.skin_match_candidates(p_name text, p_phone text default null, p_analysis_id uuid default null)
returns table (customer_id uuid, display_name text, phone text, phone_status text, has_jubelio boolean,
               has_linevu boolean, score real, strength text, reason text, order_count bigint, last_order_at timestamptz)
language sql stable set search_path = '' as $$
  with q as (
    select lower(trim(coalesce(p_name, ''))) as n, nullif(trim(p_phone), '') as ph, right(nullif(trim(p_phone), ''), 2) as tail
  ), hits as (
    select c.id, 'phone_exact' as reason, 1 as prio
    from public.customers c, q where q.ph is not null and c.phone_normalized = q.ph
    union all
    select c.id, 'name_similar', 2
    from public.customers c, q where length(q.n) >= 3 and extensions.similarity(lower(c.display_name), q.n) >= 0.3
    union all
    select jc.customer_id, 'phone_tail', 3
    from public.jubelio_contacts jc, q
    where q.tail is not null and jc.phone_status = 'masked' and jc.customer_id is not null
      and substring(jc.phone_raw from '^\*+(\d{2})') = q.tail
      and extensions.similarity(lower(jc.name), q.n) >= 0.3
  ), best as (
    select distinct on (id) id, reason from hits order by id, prio
  ), scored as (
    select cu.*, b.reason, extensions.similarity(lower(cu.display_name), q.n) as sim
    from best b join public.customers cu on cu.id = b.id cross join q
    where p_analysis_id is null or not exists (
      select 1 from public.match_reviews mr
      where mr.analysis_id = p_analysis_id and mr.candidate_customer_id = cu.id and mr.status = 'rejected')
  )
  select s.id, s.display_name, s.phone_normalized, s.phone_status, s.has_jubelio, s.has_linevu, s.sim,
         case when s.reason = 'phone_exact' and s.sim >= 0.5 then 'strong'
              when s.reason = 'phone_exact' then 'check' else 'weak' end,
         s.reason,
         (select count(*) from public.orders o where o.customer_id = s.id),
         (select max(o.ordered_at) from public.orders o where o.customer_id = s.id)
  from scored s
  order by (s.reason = 'phone_exact') desc, s.sim desc
  limit 15
$$;

-- ---------------------------------------------------------------------------------------------
-- Linking (shared by save and the review page). p_link:
--   {"mode":"existing","customer_id":…,"score":…,"reason":"phone_exact|name_similar|phone_tail|manual_search"}
--   {"mode":"new","display_name":…,"phone_normalized":"62…"|null}
-- ---------------------------------------------------------------------------------------------
create or replace function public._link_skin_analysis(p_analysis_id uuid, p_link jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a public.skin_analyses;
  cid uuid;
  ph text := nullif(p_link ->> 'phone_normalized', '');
  reason text;
begin
  select * into a from public.skin_analyses where id = p_analysis_id for update;
  if a.id is null then raise exception 'Analisis tidak ditemukan' using errcode = 'P0002'; end if;
  if a.link_status = 'linked' then raise exception 'Analisis ini sudah tertaut ke pelanggan' using errcode = 'P0001'; end if;

  if p_link ->> 'mode' = 'new' then
    if ph is not null and ph !~ '^62\d{8,12}$' then raise exception 'Nomor HP tidak valid' using errcode = '22023'; end if;
    if ph is not null and exists (select 1 from public.customers where phone_normalized = ph) then
      raise exception 'Nomor HP ini sudah dipakai pelanggan lain. Pilih pelanggan itu dari daftar kandidat.' using errcode = 'P0001';
    end if;
    insert into public.customers (display_name, phone_normalized, phone_status, gender, birth_date, has_linevu)
    values (coalesce(nullif(trim(p_link ->> 'display_name'), ''), a.linevu_name), ph,
            case when ph is null then 'missing' else 'valid' end, a.linevu_gender, a.linevu_birth_date, true)
    returning id into cid;
    reason := 'new_customer';
  elsif p_link ->> 'mode' = 'existing' then
    cid := (p_link ->> 'customer_id')::uuid;
    if not exists (select 1 from public.customers where id = cid) then
      raise exception 'Pelanggan tidak ditemukan' using errcode = 'P0002';
    end if;
    reason := coalesce(p_link ->> 'reason', 'manual_search');
  else
    raise exception 'Mode penautan tidak dikenal' using errcode = '22023';
  end if;

  update public.skin_analyses set customer_id = cid, link_status = 'linked' where id = p_analysis_id;

  -- PRD §6.4: Jubelio data wins; LineVu only fills an empty gender / birth date
  perform set_config('app.trusted_write', 'on', true);
  update public.customers
  set has_linevu = true, gender = coalesce(gender, a.linevu_gender), birth_date = coalesce(birth_date, a.linevu_birth_date)
  where id = cid;
  perform set_config('app.trusted_write', 'off', true);

  insert into public.match_reviews (analysis_id, candidate_customer_id, score, reason, status, reviewed_by, reviewed_at)
  values (p_analysis_id, cid, (p_link ->> 'score')::real, reason, 'approved', auth.uid(), now());
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'skin_link', 'skin_analyses', p_analysis_id::text,
          jsonb_build_object('customer_id', cid, 'reason', reason, 'score', p_link -> 'score'));
  return cid;
exception when unique_violation then
  raise exception 'Pelanggan ini sudah punya hasil LineVu pada tanggal ukur yang sama' using errcode = 'P0001';
end $$;

/** Review page: link an already saved (unlinked) analysis. */
create or replace function public.link_skin_analysis(p_analysis_id uuid, p_link jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  return public._link_skin_analysis(p_analysis_id, p_link);
end $$;

/** Review page "Tolak": this candidate is not the person; it is no longer suggested for this analysis. */
create or replace function public.reject_skin_candidate(p_analysis_id uuid, p_customer_id uuid, p_score real default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  insert into public.match_reviews (analysis_id, candidate_customer_id, score, reason, status, reviewed_by, reviewed_at)
  values (p_analysis_id, p_customer_id, p_score, 'name_similar', 'rejected', auth.uid(), now());
  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'skin_reject_candidate', 'skin_analyses', p_analysis_id::text, jsonb_build_object('customer_id', p_customer_id));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Save a BA-verified analysis (FR-L1…L5) in one transaction. p:
--   {id, file_hash, consent_confirmed, measured_at, linevu_name, linevu_gender, linevu_birth_date, skin_age,
--    redness_level, acne_level, skin_type, moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level,
--    dark_circle_level,
--    metrics: [{metric, avg_value, age_group_avg, grade, level, photo_path,
--               zones: [{zone_code, value, age_group_value, skin_tone_index}]}],
--    link: null | <p_link of _link_skin_analysis>}
-- Without a link the analysis lands in the review queue (FR-L7).
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_skin_analysis(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  aid uuid := coalesce((p ->> 'id')::uuid, gen_random_uuid());
  cid uuid;
  con text;
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  if coalesce((p ->> 'consent_confirmed')::boolean, false) is not true then
    raise exception 'Persetujuan pelanggan wajib dicentang' using errcode = '22023';
  end if;

  begin
    insert into public.skin_analyses (id, customer_id, measured_at, linevu_name, linevu_gender, linevu_birth_date, skin_age,
      redness_level, acne_level, skin_type, moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level,
      dark_circle_level, status, link_status, file_hash, consent_confirmed, uploaded_by, verified_by)
    select aid, null, r.measured_at, r.linevu_name, r.linevu_gender, r.linevu_birth_date, r.skin_age,
      r.redness_level, r.acne_level, r.skin_type, r.moisture_total, r.moisture_t_zone, r.moisture_u_zone, r.skin_tone_level,
      r.dark_circle_level, 'verified', 'unlinked', r.file_hash, true, auth.uid(), auth.uid()
    from jsonb_to_record(p) as r(measured_at date, linevu_name text, linevu_gender text, linevu_birth_date date,
      skin_age smallint, redness_level smallint, acne_level smallint, skin_type text, moisture_total smallint,
      moisture_t_zone smallint, moisture_u_zone smallint, skin_tone_level smallint, dark_circle_level smallint, file_hash text);
  exception when unique_violation then
    get stacked diagnostics con = constraint_name;
    raise exception 'File PDF ini sudah pernah diunggah' using errcode = 'P0001', hint = con;
  end;

  insert into public.skin_metrics (analysis_id, metric, avg_value, age_group_avg, grade, level, photo_path)
  select aid, m.metric, m.avg_value, m.age_group_avg, m.grade, m.level, m.photo_path
  from jsonb_to_recordset(coalesce(p -> 'metrics', '[]')) as m(metric text, avg_value smallint, age_group_avg smallint,
                                                                grade text, level smallint, photo_path text);

  insert into public.skin_metric_zones (analysis_id, metric, zone_code, value, age_group_value, skin_tone_index)
  select aid, x ->> 'metric', z.zone_code, z.value, z.age_group_value, z.skin_tone_index
  from jsonb_array_elements(coalesce(p -> 'metrics', '[]')) x
  cross join jsonb_to_recordset(coalesce(x -> 'zones', '[]')) as z(zone_code text, value smallint, age_group_value smallint,
                                                                   skin_tone_index smallint);

  insert into public.audit_logs (user_id, action, entity, entity_id, meta)
  values (auth.uid(), 'skin_upload', 'skin_analyses', aid::text, jsonb_build_object('measured_at', p ->> 'measured_at'));

  if jsonb_typeof(p -> 'link') = 'object' then
    cid := public._link_skin_analysis(aid, p -> 'link');
  end if;
  return jsonb_build_object('id', aid, 'customer_id', cid);
end $$;

/** Bytes used by skin photos, for the adaptive compression budget (photo.ts policyForUsage). */
create or replace function public.skin_photo_usage() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint from storage.objects
  where bucket_id = 'skin-photos' and public.can_read()
$$;

revoke all on function public._link_skin_analysis(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.skin_match_candidates(text, text, uuid), public.link_skin_analysis(uuid, jsonb),
  public.reject_skin_candidate(uuid, uuid, real), public.save_skin_analysis(jsonb), public.skin_photo_usage()
  from public, anon;
grant execute on function public.skin_match_candidates(text, text, uuid), public.link_skin_analysis(uuid, jsonb),
  public.reject_skin_candidate(uuid, uuid, real), public.save_skin_analysis(jsonb), public.skin_photo_usage()
  to authenticated;
grant execute on function public._link_skin_analysis(uuid, jsonb) to service_role;
