-- Sprint 5 (Dec 2026):
--   A2 follow-up rules can also start from the last skin check ("Ajakan cek kulit ulang", 6 weeks)
--   A3 how-to-use notes per product ({cara_pakai} in messages), edited by admins, never touched by the sync
--   B4 follow-up activity per BA for supervisors (no targets)
--   C5 customer form via QR at the till: the customer fills in birth date, gender and WhatsApp consent; staff enter
--      it into Jubelio (still the source of truth) and tick it off; consent is stored in the app
--   C6 "data lengkap" = valid phone + birth date + gender: badge, list filter, task "Lengkapi data member"

-- A2 ---------------------------------------------------------------------------------------------------------------
alter table public.followup_rules add column trigger text not null default 'purchase' check (trigger in ('purchase', 'skin_check'));
alter table public.followups add column source_analysis_id uuid references public.skin_analyses (id) on delete set null;
insert into public.followup_rules (name, days_after, template_id, is_active, trigger)
select 'Ajakan cek kulit ulang', 42, t.id, true, 'skin_check' from public.message_templates t where t.name = 'Ajakan cek kulit ulang'
  and not exists (select 1 from public.followup_rules r where r.name = 'Ajakan cek kulit ulang');

-- A3 ---------------------------------------------------------------------------------------------------------------
alter table public.products add column usage_note text check (length(usage_note) <= 300);
create policy products_update on public.products for update to authenticated using (public.is_admin()) with check (public.is_admin());
grant update (usage_note) on public.products to authenticated;

-- C5 / C6 ----------------------------------------------------------------------------------------------------------
alter table public.customers add column wa_consent_at timestamptz;
alter table public.followups drop constraint followups_kind_check;
alter table public.followups add constraint followups_kind_check
  check (kind in ('manual', 'birthday', 'new_member', 'rule', 'opportunity', 'at_risk', 'complete_data'));
alter table public.task_dismissals drop constraint task_dismissals_kind_check;
alter table public.task_dismissals add constraint task_dismissals_kind_check
  check (kind in ('birthday', 'new_member', 'rule', 'opportunity', 'at_risk', 'complete_data'));

create table public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security; -- read only through the functions below
grant all on public.app_settings to service_role;
insert into public.app_settings (key, value) values ('qr_form_token', replace(gen_random_uuid()::text, '-', ''));

create table public.customer_submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  full_name text not null check (length(full_name) between 2 and 100),
  phone_normalized text not null check (phone_normalized ~ '^628[0-9]{7,11}$'),
  birth_date date check (birth_date between date '1920-01-01' and current_date),
  gender text check (gender in ('female', 'male')),
  email text check (length(email) <= 200),
  wa_consent boolean not null default false,
  customer_id uuid references public.customers (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'done', 'rejected')),
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz
);
create index customer_submissions_pending on public.customer_submissions (created_at desc) where status = 'pending';
create index customer_submissions_phone on public.customer_submissions (phone_normalized, created_at desc);
alter table public.customer_submissions enable row level security;
create policy customer_submissions_select on public.customer_submissions for select to authenticated using (public.is_staff() or public.my_role() = 'developer');
create policy customer_submissions_delete on public.customer_submissions for delete to authenticated using (public.is_admin());
grant select, delete on public.customer_submissions to authenticated;
grant all on public.customer_submissions to service_role;

/** Public (no login): the QR form posts here. A wrong token, a filled honeypot or too many posts are refused. */
create or replace function public.submit_customer_form(p_token text, p_name text, p_phone text, p_birth_date date default null,
  p_gender text default null, p_email text default null, p_consent boolean default false, p_website text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); cid uuid;
begin
  if p_token is distinct from (select value from public.app_settings where key = 'qr_form_token') then
    raise exception 'Formulir tidak berlaku. Pindai ulang QR di kasir.' using errcode = '42501';
  end if;
  if coalesce(p_website, '') <> '' then return jsonb_build_object('ok', true); end if; -- bots fill hidden fields; pretend it worked
  if digits like '0%' then digits := '62' || substr(digits, 2); elsif digits like '8%' then digits := '62' || digits; end if;
  if digits !~ '^628[0-9]{7,11}$' then raise exception 'Nomor WhatsApp tidak valid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Nama wajib diisi' using errcode = '22023'; end if;
  if (select count(*) from public.customer_submissions where phone_normalized = digits and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.customer_submissions where created_at > now() - interval '1 day') >= 300 then
    raise exception 'Terlalu banyak kiriman. Coba lagi besok atau minta bantuan kasir.' using errcode = '54000';
  end if;
  select c.id into cid from public.customers c where c.phone_normalized = digits;
  insert into public.customer_submissions (full_name, phone_normalized, birth_date, gender, email, wa_consent, customer_id)
  values (trim(p_name), digits, p_birth_date, nullif(p_gender, ''), nullif(trim(coalesce(p_email, '')), ''), coalesce(p_consent, false), cid);
  return jsonb_build_object('ok', true);
end $$;

/** Staff tick a submission off after entering it into Jubelio (or reject it); consent goes to the customer. */
create or replace function public.handle_submission(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.customer_submissions;
begin
  if not public.is_staff() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  if p_status not in ('done', 'rejected') then raise exception 'Status tidak dikenal' using errcode = '22023'; end if;
  update public.customer_submissions set status = p_status, handled_by = auth.uid(), handled_at = now(),
    customer_id = coalesce(customer_id, (select c.id from public.customers c where c.phone_normalized = phone_normalized))
  where id = p_id returning * into s;
  if s.id is null then raise exception 'Isian tidak ditemukan' using errcode = 'P0002'; end if;
  if p_status = 'done' and s.wa_consent and s.customer_id is not null then
    perform set_config('app.trusted_write', 'on', true);
    update public.customers set wa_consent_at = coalesce(wa_consent_at, s.created_at) where id = s.customer_id;
  end if;
end $$;

/** The form link for staff ({link_formulir}) and the QR page; admins may issue a new token (old QR stops working). */
create or replace function public.qr_form_token() returns text
language sql stable security definer set search_path = '' as $$
  select case when public.can_read() then (select value from public.app_settings where key = 'qr_form_token') end
$$;
create or replace function public.rotate_qr_form_token() returns text
language plpgsql security definer set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not public.is_admin() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  update public.app_settings set value = t, updated_at = now() where key = 'qr_form_token';
  return t;
end $$;

revoke all on function public.submit_customer_form(text, text, text, date, text, text, boolean, text), public.handle_submission(uuid, text),
  public.qr_form_token(), public.rotate_qr_form_token() from public;
grant execute on function public.submit_customer_form(text, text, text, date, text, text, boolean, text) to anon, authenticated;
grant execute on function public.handle_submission(uuid, text), public.qr_form_token(), public.rotate_qr_form_token() to authenticated;

-- B4 ---------------------------------------------------------------------------------------------------------------
/** Per staff member, in a WIB date range: follow-ups created, sent, replied, bought, and purchases within 14 days. */
create or replace function public.followup_activity(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz := (p_from::timestamp at time zone 'Asia/Jakarta'); t1 timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Jakarta');
begin
  if not (public.is_supervisor() or public.my_role() = 'developer') then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  if p_to < p_from then raise exception 'Periode tidak valid' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.sent desc, x.name)
    from (
      select p.id as user_id, coalesce(nullif(p.full_name, ''), p.username) as name, p.role,
             count(*) filter (where f.created_at >= t0 and f.created_at < t1) as created,
             count(*) filter (where f.sent_at >= t0 and f.sent_at < t1) as sent,
             count(*) filter (where f.replied_at >= t0 and f.replied_at < t1) as replied,
             count(*) filter (where f.status = 'bought' and f.closed_at >= t0 and f.closed_at < t1) as bought,
             count(a.followup_id) filter (where f.sent_at >= t0 and f.sent_at < t1) as converted,
             coalesce(sum(a.grand_total) filter (where f.sent_at >= t0 and f.sent_at < t1), 0) as revenue
      from public.followups f
      join public.profiles p on p.id = f.created_by
      left join public.followup_attribution a on a.followup_id = f.id
      where (f.created_at >= t0 and f.created_at < t1) or (f.sent_at >= t0 and f.sent_at < t1)
         or (f.replied_at >= t0 and f.replied_at < t1) or (f.closed_at >= t0 and f.closed_at < t1)
      group by p.id
    ) x), '[]');
end $$;
grant execute on function public.followup_activity(date, date) to authenticated;

-- staff may record WhatsApp consent (given in person) next to notes and do-not-contact
CREATE OR REPLACE FUNCTION public.customers_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if public.is_admin() or (select auth.role()) = 'service_role'
     or current_setting('app.trusted_write', true) = 'on' then return new; end if;
  if (to_jsonb(new) - '{notes,do_not_contact,wa_consent_at,updated_at}'::text[])
     is distinct from (to_jsonb(old) - '{notes,do_not_contact,wa_consent_at,updated_at}'::text[]) then
    raise exception 'Hanya catatan, penanda jangan-dihubungi, dan persetujuan WhatsApp yang boleh diubah' using errcode = '42501';
  end if;
  return new;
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
      'notes', c.notes, 'first_seen_at', c.first_seen_at, 'wa_consent_at', c.wa_consent_at, 'data_complete', (c.phone_status = 'valid' and c.birth_date is not null and c.gender is not null),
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

drop function public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, text, int, int);
CREATE OR REPLACE FUNCTION public.customer_search(p_q text DEFAULT NULL::text, p_segment text DEFAULT 'store'::text, p_source text DEFAULT NULL::text, p_channel text DEFAULT NULL::text, p_has_skin boolean DEFAULT NULL::boolean, p_skin_type text DEFAULT NULL::text, p_min_spend numeric DEFAULT NULL::numeric, p_max_spend numeric DEFAULT NULL::numeric, p_last_from date DEFAULT NULL::date, p_last_to date DEFAULT NULL::date, p_member boolean DEFAULT NULL::boolean, p_salesman bigint DEFAULT NULL::bigint, p_rfm text DEFAULT NULL::text, p_complete boolean DEFAULT NULL::boolean, p_sort text DEFAULT 'last_order'::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, display_name text, phone text, phone_status text, has_jubelio boolean, has_linevu boolean, order_count bigint, total_spend numeric, last_order_at timestamp with time zone, channels text[], last_skin_at date, skin_type text, next_followup date, followup_overdue boolean, do_not_contact boolean, is_store boolean, member_since timestamp with time zone, last_salesman text, rfm_segment text, data_complete boolean, total_count bigint)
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
      and (p_complete is null or (c.phone_status = 'valid' and c.birth_date is not null and c.gender is not null) = p_complete)
  )
  select b.id, b.display_name,
         case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
         b.phone_status, b.has_jubelio, b.has_linevu, coalesce(b.n, 0), coalesce(b.spend, 0), b.last_at,
         coalesce(b.chans, '{}'), b.skin_at, b.stype, b.next_date, b.next_date < public.wib_today(),
         b.do_not_contact, b.in_store, b.member_at, b.last_ba, b.rfm_seg,
         (b.phone_status = 'valid' and b.birth_date is not null and b.gender is not null), count(*) over ()
  from base b
  order by
    case when p_sort = 'name' then lower(b.display_name) end asc,
    case when p_sort = 'spend' then coalesce(b.spend, 0) end desc,
    case when p_sort = 'last_skin' then b.skin_at end desc nulls last,
    case when p_sort = 'member_since' then b.member_at end desc nulls last,
    b.last_at desc nulls last, b.display_name
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $function$;
grant execute on function public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, boolean, text, int, int) to authenticated;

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
    select distinct on (r.id, o.id) r.id as rule_id, r.name as rule_name, r.template_id, 'purchase'::text as trigger,
           o.id as order_id, null::uuid as analysis_id, o.ordered_at,
           c.id as customer_id, c.display_name as name, c.phone, c.do_not_contact,
           coalesce(r.product_id, oi.product_id) as product_id,
           -- a rule for one product names that product; otherwise every product of the purchase ("A, B dan C")
           coalesce(rp.name, public.list_id(array(
             select x.product_name from (select distinct on (i2.product_name) i2.product_name, i2.unit_price from public.order_items i2
                                         where i2.order_id = o.id and not i2.is_free_gift order by i2.product_name, i2.unit_price desc) x
             order by x.unit_price desc, x.product_name))) as product,
           -- how-to-use notes of those products ({cara_pakai})
           (select string_agg(pp.name || ': ' || pp.usage_note, E'\n' order by pp.name) from public.products pp
             where pp.usage_note is not null and pp.id in (select i3.product_id from public.order_items i3 where i3.order_id = o.id and not i3.is_free_gift)
               and (r.product_id is null or pp.id = r.product_id)) as usage
    from public.followup_rules r
    join public.orders o on o.channel = 'pos' and o.status = 'COMPLETED'
      and (o.ordered_at at time zone 'Asia/Jakarta')::date + r.days_after between today - 6 and today
    join cust c on c.id = o.customer_id
    join public.order_items oi on oi.order_id = o.id and not oi.is_free_gift and (r.product_id is null or oi.product_id = r.product_id)
    left join public.products rp on rp.id = r.product_id
    where r.is_active and r.trigger = 'purchase'
      and not exists (select 1 from public.followups f where f.followup_rule_id = r.id and f.source_order_id = o.id)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'rule' and d.ref = r.id || ':' || o.id)
      -- a newer purchase already supersedes an older one for the same rule
      and not exists (select 1 from public.orders o2 where o2.customer_id = o.customer_id and o2.channel = 'pos'
                      and o2.status = 'COMPLETED' and o2.ordered_at > o.ordered_at)
    order by r.id, o.id, oi.unit_price desc
  ),
  -- A2: rules counted from the latest skin check (no newer check, no follow-up from this rule for it yet)
  skin_hits as (
    select r.id as rule_id, r.name as rule_name, r.template_id, 'skin_check'::text as trigger, null::uuid as order_id, a.id as analysis_id,
           (a.measured_at::timestamp at time zone 'Asia/Jakarta') as ordered_at, c.id as customer_id, c.display_name as name, c.phone,
           c.do_not_contact, null::uuid as product_id, null::text as product, null::text as usage
    from public.followup_rules r
    join (select distinct on (x.customer_id) x.id, x.customer_id, x.measured_at from public.skin_analyses x
          where x.customer_id is not null order by x.customer_id, x.measured_at desc) a on a.measured_at + r.days_after between today - 6 and today
    join cust c on c.id = a.customer_id
    where r.is_active and r.trigger = 'skin_check'
      and not exists (select 1 from public.followups f where f.followup_rule_id = r.id and f.source_analysis_id = a.id)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'rule' and d.ref = r.id || ':' || a.id)
  ),
  -- C6: members (bought in the store) whose data is incomplete, most recent buyers first; once a month at most
  incomplete as (
    select c.id as customer_id, c.display_name as name, c.phone, c.do_not_contact, m.since,
           (select max(o.ordered_at) from public.orders o where o.customer_id = c.id and o.channel = 'pos' and o.status = 'COMPLETED') as last_at,
           array_remove(array[case when cc.phone_status <> 'valid' then 'phone' end, case when cc.birth_date is null then 'birth_date' end,
                              case when cc.gender is null then 'gender' end], null) as missing
    from mem m join cust c on c.id = m.customer_id join public.customers cc on cc.id = c.id
    where not (cc.phone_status = 'valid' and cc.birth_date is not null and cc.gender is not null)
      and cc.phone_status = 'valid' -- without a WhatsApp number nobody can be asked
      and not exists (select 1 from public.followups f where f.customer_id = c.id and f.kind = 'complete_data' and f.created_at > now() - interval '30 days')
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'complete_data' and d.ref = to_char(today, 'YYYY-MM'))
      and not exists (select 1 from public.customer_submissions s where s.phone_normalized = cc.phone_normalized and s.created_at > now() - interval '30 days')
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
    'rules', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordered_at) from (
                select * from (select * from rule_hits union all select * from skin_hits) h order by ordered_at limit 50) x), '[]'),
    'incomplete', coalesce((select jsonb_agg(to_jsonb(x) order by x.last_at desc) from (select * from incomplete order by last_at desc limit 20) x), '[]'),
    'opportunities', coalesce((select jsonb_agg(to_jsonb(x) order by x.measured_at desc) from (select * from opp order by measured_at desc limit 50) x), '[]'),
    'at_risk', coalesce((select jsonb_agg(to_jsonb(x) order by x.spend_12m desc) from (select * from risk order by spend_12m desc limit 20) x), '[]')
  ) into out;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.nav_counts(p_mine boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  t := public.tasks_today(p_mine);
  return jsonb_build_object(
    'tasks', jsonb_array_length(t -> 'due') + jsonb_array_length(t -> 'birthdays') + jsonb_array_length(t -> 'new_members')
             + jsonb_array_length(t -> 'rules') + jsonb_array_length(t -> 'opportunities') + jsonb_array_length(t -> 'at_risk')
             + jsonb_array_length(t -> 'incomplete'),
    'review', (select count(*) from public.skin_analyses where link_status = 'unlinked'),
    'forms', (select count(*) from public.customer_submissions where status = 'pending'));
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
    'complete_members', (select count(*) from mem join public.customers c on c.id = mem.customer_id where (c.phone_status = 'valid' and c.birth_date is not null and c.gender is not null)),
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
  -- a BA sees only their own line in "Kinerja BA" (roles, 20261206000001)
  if public.my_role() = 'ba' then
    out := out || jsonb_build_object(
      'salesmen_month', coalesce((select jsonb_agg(x) from jsonb_array_elements(out -> 'salesmen_month') x
                                  where (x ->> 'salesman_id')::bigint = (select s.salesman_id from public.jubelio_salesmen s where s.profile_id = auth.uid())), '[]'),
      'salesmen_prev', coalesce((select jsonb_agg(x) from jsonb_array_elements(out -> 'salesmen_prev') x
                                 where (x ->> 'salesman_id')::bigint = (select s.salesman_id from public.jubelio_salesmen s where s.profile_id = auth.uid())), '[]'));
  end if;
  return out;
end $function$;

-- template for C6: ask members to complete their data through the form link
insert into public.message_templates (name, body)
select 'Lengkapi data member', 'Halo Kak {nama}, terima kasih sudah menjadi member Primaderma Center. Supaya kami bisa mengirim ucapan ulang tahun dan info yang sesuai, boleh bantu lengkapi data Kakak di sini ya: {link_formulir} (sekitar 1 menit). Terima kasih 😊'
where not exists (select 1 from public.message_templates where name = 'Lengkapi data member');
