-- Sprint 2 (A + B): BA daily work (tasks, birthdays, timeline, quick card), product suggestions from skin results,
-- rule-based follow-up suggestions (BA still sends), follow-up → purchase attribution, RFM segments.
-- Nothing here messages a customer by itself: every rule produces a suggestion a BA accepts or skips.

-- ---------------------------------------------------------------------------------------------
-- Rules (admin-managed)
-- ---------------------------------------------------------------------------------------------
create table public.product_rules (
  id uuid primary key default gen_random_uuid(),
  -- metric: a LineVu metric graded in `grades`; moisture: moisture_total below `max_value`; skin_type: equals
  kind text not null check (kind in ('metric', 'moisture', 'skin_type')),
  metric text check (metric in ('pores', 'wrinkles', 'hidden_wrinkles', 'pigmentation', 'melanin', 'red', 'brown',
                                'sebum', 'porphyrin', 'skin_tone', 'radiance')),
  grades text[] not null default '{bad}',
  max_value smallint,
  skin_type text check (skin_type in ('dry', 'normal', 'oily', 'combination')),
  product_id uuid not null references public.products (id) on delete cascade,
  note text,
  priority smallint not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_rules_shape check (
    (kind = 'metric' and metric is not null) or (kind = 'moisture' and max_value is not null)
    or (kind = 'skin_type' and skin_type is not null))
);
create trigger product_rules_updated_at before update on public.product_rules for each row execute function public.set_updated_at();

create table public.followup_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  days_after smallint not null check (days_after between 1 and 365),
  product_id uuid references public.products (id) on delete cascade, -- null = any purchase at the store
  template_id uuid references public.message_templates (id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger followup_rules_updated_at before update on public.followup_rules for each row execute function public.set_updated_at();

-- a suggestion a BA skipped (kind + ref identify it, e.g. birthday + year, rule + order)
create table public.task_dismissals (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  kind text not null check (kind in ('birthday', 'new_member', 'rule', 'opportunity', 'at_risk')),
  ref text not null,
  dismissed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (customer_id, kind, ref)
);

alter table public.followups
  add column kind text not null default 'manual'
    check (kind in ('manual', 'birthday', 'new_member', 'rule', 'opportunity', 'at_risk')),
  add column followup_rule_id uuid references public.followup_rules (id) on delete set null,
  add column source_order_id uuid references public.orders (id) on delete set null;
create index followups_rule_order on public.followups (followup_rule_id, source_order_id) where followup_rule_id is not null;
create index followups_sent on public.followups (sent_at) where sent_at is not null;

alter table public.product_rules enable row level security;
alter table public.followup_rules enable row level security;
alter table public.task_dismissals enable row level security;
create policy product_rules_select on public.product_rules for select to authenticated using (public.can_read());
create policy product_rules_write on public.product_rules for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy followup_rules_select on public.followup_rules for select to authenticated using (public.can_read());
create policy followup_rules_write on public.followup_rules for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy task_dismissals_select on public.task_dismissals for select to authenticated using (public.can_read());
create policy task_dismissals_insert on public.task_dismissals for insert to authenticated with check (public.is_staff());
create policy task_dismissals_delete on public.task_dismissals for delete to authenticated using (public.is_admin() or dismissed_by = (select auth.uid()));
grant select, insert, update, delete on public.product_rules, public.followup_rules to authenticated;
grant select, insert, delete on public.task_dismissals to authenticated;
grant all on public.product_rules, public.followup_rules, public.task_dismissals to service_role;

-- templates for the new task kinds + starter rules (admins tune them on the Aturan page)
insert into public.message_templates (name, body)
select v.name, v.body from (values
  ('Ucapan ulang tahun', 'Selamat ulang tahun, Kak {nama}! 🎉 Semoga sehat dan bahagia selalu. Terima kasih sudah menjadi pelanggan Primaderma Center. Kalau mau cek kulit atau konsultasi, kami siap membantu ya, Kak.'),
  ('Sapa member baru', 'Halo Kak {nama}, terima kasih sudah berbelanja di Primaderma Center 😊 Kalau ada pertanyaan soal cara pakai {produk} atau mau cek kulit gratis dengan LineVu, kabari kami saja ya, Kak.')
) as v(name, body)
where not exists (select 1 from public.message_templates t where t.name = v.name);

insert into public.followup_rules (name, days_after, product_id, template_id, is_active)
select v.name, v.days, null, (select id from public.message_templates where name = v.template), v.active
from (values ('Tanya kabar setelah belanja', 14, 'Tanya kabar setelah pemakaian', true),
             ('Pengingat restock', 45, 'Pengingat produk hampir habis', false)) as v(name, days, template, active)
where not exists (select 1 from public.followup_rules r where r.name = v.name);

-- ---------------------------------------------------------------------------------------------
-- RFM (store customers, COMPLETED orders). Thresholds from the store's own cadence (30 Nov 2026):
-- gap between purchases p50 25 d, p75 53 d, p90 112 d → active ≤ 60 d, at risk 61–120, almost lost 121–240.
-- ---------------------------------------------------------------------------------------------
create or replace function public.customer_rfm() returns table (
  customer_id uuid, last_at timestamptz, first_at timestamptz, orders_12m bigint, spend_12m numeric, segment text)
language sql stable set search_path = '' as $$
  with st as (select distinct s.customer_id from public.store_customer_ids() s),
  o as (
    select x.customer_id, max(x.ordered_at) as last_at, min(x.ordered_at) as first_at,
           count(*) filter (where x.ordered_at > now() - interval '12 months') as f12,
           coalesce(sum(x.grand_total) filter (where x.ordered_at > now() - interval '12 months'), 0) as m12
    from public.orders x join st on st.customer_id = x.customer_id
    where x.status = 'COMPLETED' group by x.customer_id
  )
  select o.customer_id, o.last_at, o.first_at, o.f12, o.m12,
    case
      when o.last_at > now() - interval '60 days' then
        case when o.f12 >= 4 then 'loyal' when o.f12 >= 2 then 'potential'
             when o.first_at > now() - interval '60 days' then 'new' else 'potential' end
      when o.last_at > now() - interval '120 days' then 'at_risk'
      when o.last_at > now() - interval '240 days' then 'almost_lost'
      else 'inactive'
    end
  from o
$$;

-- ---------------------------------------------------------------------------------------------
-- Tasks for today (FR-F5 extended). p_mine: limit to the caller's customers (served by their linked salesman,
-- or follow-ups they created). Items carry what the UI needs to prefill a follow-up.
-- ---------------------------------------------------------------------------------------------
create or replace function public.tasks_today(p_mine boolean default false, p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    select distinct on (r.id, o.id) r.id as rule_id, r.name as rule_name, r.template_id, o.id as order_id, o.ordered_at,
           c.id as customer_id, c.display_name as name, c.phone, c.do_not_contact,
           coalesce(r.product_id, oi.product_id) as product_id, coalesce(rp.name, oi.product_name) as product
    from public.followup_rules r
    join public.orders o on o.channel = 'pos' and o.status = 'COMPLETED'
      and (o.ordered_at at time zone 'Asia/Jakarta')::date + r.days_after between today - 6 and today
    join cust c on c.id = o.customer_id
    join public.order_items oi on oi.order_id = o.id and not oi.is_free_gift and (r.product_id is null or oi.product_id = r.product_id)
    left join public.products rp on rp.id = r.product_id
    where r.is_active
      and not exists (select 1 from public.followups f where f.followup_rule_id = r.id and f.source_order_id = o.id)
      and not exists (select 1 from dismissed d where d.customer_id = c.id and d.kind = 'rule' and d.ref = r.id || ':' || o.id)
      -- a newer purchase already supersedes an older one for the same rule
      and not exists (select 1 from public.orders o2 where o2.customer_id = o.customer_id and o2.channel = 'pos'
                      and o2.status = 'COMPLETED' and o2.ordered_at > o.ordered_at)
    order by r.id, o.id, oi.unit_price desc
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
    'new_members', coalesce((select jsonb_agg(to_jsonb(x) order by x.since desc) from (select * from new_members order by since desc limit 50) x), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordered_at) from (select * from rule_hits order by ordered_at limit 50) x), '[]'),
    'opportunities', coalesce((select jsonb_agg(to_jsonb(x) order by x.measured_at desc) from (select * from opp order by measured_at desc limit 50) x), '[]'),
    'at_risk', coalesce((select jsonb_agg(to_jsonb(x) order by x.spend_12m desc) from (select * from risk order by spend_12m desc limit 20) x), '[]')
  ) into out;
  return out;
end $$;

/** Menu badges: tasks waiting (all kinds) and the LineVu review queue. Cheap enough to poll. */
create or replace function public.nav_counts(p_mine boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t jsonb;
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  t := public.tasks_today(p_mine);
  return jsonb_build_object(
    'tasks', jsonb_array_length(t -> 'due') + jsonb_array_length(t -> 'birthdays') + jsonb_array_length(t -> 'new_members')
             + jsonb_array_length(t -> 'rules') + jsonb_array_length(t -> 'opportunities') + jsonb_array_length(t -> 'at_risk'),
    'review', (select count(*) from public.skin_analyses where link_status = 'unlinked'));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Customer timeline (A4): orders, skin checks, follow-ups — newest first
-- ---------------------------------------------------------------------------------------------
create or replace function public.customer_timeline(p_id uuid, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_read() then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(e order by (e ->> 'at')::timestamptz desc) from (
     select e from (
      select jsonb_build_object('type', 'order', 'at', o.ordered_at, 'id', o.id, 'channel', o.channel, 'status', o.status,
               'total', o.grand_total, 'order_no', o.order_no, 'salesman', o.salesman_name,
               'items', (select jsonb_agg(oi.product_name order by oi.unit_price desc) from public.order_items oi
                         where oi.order_id = o.id and not oi.is_free_gift)) as e
      from public.orders o where o.customer_id = p_id
      union all
      select jsonb_build_object('type', 'skin', 'at', (a.measured_at::timestamp at time zone 'Asia/Jakarta'), 'id', a.id,
               'skin_type', a.skin_type, 'skin_age', a.skin_age, 'moisture', a.moisture_total,
               'bad', (select jsonb_agg(m.metric) from public.skin_metrics m where m.analysis_id = a.id and m.grade = 'bad'))
      from public.skin_analyses a where a.customer_id = p_id
      union all
      select jsonb_build_object('type', 'followup', 'at', coalesce(f.closed_at, f.replied_at, f.sent_at, f.created_at), 'id', f.id,
               'status', f.status, 'kind', f.kind, 'planned_date', f.planned_date, 'product', coalesce(p.name, f.product_text),
               'outcome', f.outcome_note)
      from public.followups f left join public.products p on p.id = f.product_id where f.customer_id = p_id
     ) u(e)
     order by (e ->> 'at')::timestamptz desc   -- newest first, then cut
     limit p_limit
    ) t(e)), '[]');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Attribution (B8): the first purchase within 14 days after a follow-up was sent
-- ---------------------------------------------------------------------------------------------
create or replace view public.followup_attribution with (security_barrier) as
  select f.id as followup_id, o.id as order_id, o.ordered_at, o.grand_total, o.channel,
         exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.product_id = f.product_id) as product_match
  from public.followups f
  join lateral (
    select o.* from public.orders o
    where o.customer_id = f.customer_id and o.status not in ('CANCELED', 'CANCELLED', 'RETURNED')
      and o.ordered_at >= f.sent_at and o.ordered_at < f.sent_at + interval '14 days'
    order by o.ordered_at limit 1
  ) o on true
  where f.sent_at is not null and public.can_read();

create or replace function public.followup_conversion(p_days int default 30) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.can_read() then jsonb_build_object(
    'days', p_days,
    'sent', (select count(*) from public.followups f where f.sent_at > now() - make_interval(days => p_days)),
    'converted', (select count(*) from public.followup_attribution a join public.followups f on f.id = a.followup_id
                  where f.sent_at > now() - make_interval(days => p_days)),
    'revenue', (select coalesce(sum(a.grand_total), 0) from public.followup_attribution a join public.followups f on f.id = a.followup_id
                where f.sent_at > now() - make_interval(days => p_days)))
  end
$$;

/** Dashboard: store customers per RFM segment. */
create or replace function public.rfm_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.can_read() then coalesce(jsonb_object_agg(segment, n), '{}') end
  from (select segment, count(*) as n from public.customer_rfm() group by segment) t
$$;

revoke all on function public.customer_rfm(), public.tasks_today(boolean, int), public.nav_counts(boolean),
  public.customer_timeline(uuid, int), public.followup_conversion(int), public.rfm_summary() from public, anon;
grant execute on function public.tasks_today(boolean, int), public.nav_counts(boolean), public.customer_timeline(uuid, int),
  public.followup_conversion(int), public.rfm_summary() to authenticated;
grant execute on function public.customer_rfm() to service_role;
grant select on public.followup_attribution to authenticated;


-- ---------------------------------------------------------------------------------------------
-- customer_search (replaces 20261202000002): + RFM segment filter and column
-- ---------------------------------------------------------------------------------------------
drop function public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, int, int);

create or replace function public.customer_search(
  p_q text default null,
  p_segment text default 'store',   -- store | marketplace | all
  p_source text default null,       -- jubelio | linevu | both
  p_channel text default null,      -- shopee | tiktok | tokopedia | pos | other
  p_has_skin boolean default null,
  p_skin_type text default null,
  p_min_spend numeric default null,
  p_max_spend numeric default null,
  p_last_from date default null,
  p_last_to date default null,
  p_member boolean default null,
  p_salesman bigint default null,   -- BA who served the customer at the POS (Sprint 1 item 2)
  p_rfm text default null,          -- Sprint 2: loyal | potential | new | at_risk | almost_lost | inactive
  p_sort text default 'last_order', -- last_order | spend | name | last_skin | member_since
  p_limit int default 50,
  p_offset int default 0
) returns table (
  id uuid, display_name text, phone text, phone_status text, has_jubelio boolean, has_linevu boolean,
  order_count bigint, total_spend numeric, last_order_at timestamptz, channels text[], last_skin_at date,
  skin_type text, next_followup date, followup_overdue boolean, do_not_contact boolean,
  is_store boolean, member_since timestamptz, last_salesman text, rfm_segment text, total_count bigint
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
    from public.orders x where x.customer_id is not null group by x.customer_id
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
  )
  select b.id, b.display_name,
         case when dev then public.mask_phone(b.phone_normalized) else b.phone_normalized end,
         b.phone_status, b.has_jubelio, b.has_linevu, coalesce(b.n, 0), coalesce(b.spend, 0), b.last_at,
         coalesce(b.chans, '{}'), b.skin_at, b.stype, b.next_date, b.next_date < public.wib_today(),
         b.do_not_contact, b.in_store, b.member_at, b.last_ba, b.rfm_seg, count(*) over ()
  from base b
  order by
    case when p_sort = 'name' then lower(b.display_name) end asc,
    case when p_sort = 'spend' then coalesce(b.spend, 0) end desc,
    case when p_sort = 'last_skin' then b.skin_at end desc nulls last,
    case when p_sort = 'member_since' then b.member_at end desc nulls last,
    b.last_at desc nulls last, b.display_name
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $$;

revoke all on function public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, text, int, int) from public, anon;
grant execute on function public.customer_search(text, text, text, text, boolean, text, numeric, numeric, date, date, boolean, bigint, text, text, int, int) to authenticated;


-- customer_detail (replaces 20261202000002): + RFM segment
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
      'notes', c.notes, 'first_seen_at', c.first_seen_at,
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
      from public.orders o where o.customer_id = c.id),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object('channel', t.channel, 'orders', t.n, 'spend', t.spend) order by t.n desc)
      from (select o.channel, count(*) as n, sum(o.grand_total) as spend from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' group by o.channel) t), '[]'),
    'salesmen', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.salesman_name, 'orders', t.n, 'last_at', t.last_at) order by t.n desc, t.last_at desc)
      from (select o.salesman_name, count(*) as n, max(o.ordered_at) as last_at from public.orders o
            where o.customer_id = c.id and o.status = 'COMPLETED' and o.salesman_name is not null group by o.salesman_name) t), '[]')
  ) into out;
  return out;
end $$;
