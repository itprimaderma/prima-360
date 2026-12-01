-- Auto follow-ups (owner's decision, Dec 2026): every new store sale (Jubelio POS invoice) creates a planned
-- follow-up right away for each active after-purchase rule marked auto_create ("Tanya kabar setelah belanja", H+7):
-- message prepared from the rule's template, products of the sale, assigned to the BA who served (when linked).
-- A newer purchase replaces the customer's older planned auto follow-up of the same rule. Manual follow-ups stay.

alter table public.followup_rules add column auto_create boolean not null default false;
update public.followup_rules set auto_create = true where name = 'Tanya kabar setelah belanja' and trigger = 'purchase';

alter table public.followups add column assigned_to uuid references public.profiles (id) on delete set null;
create index followups_assigned_planned on public.followups (assigned_to) where status = 'planned';
create unique index followups_rule_order_key on public.followups (followup_rule_id, source_order_id)
  where followup_rule_id is not null and source_order_id is not null;

/** Template text for a follow-up created without a person typing it ({nama}, {produk}, {cara_pakai}, …). */
create or replace function public.render_message(p_body text, p_name text, p_product text, p_usage text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(replace(p_body,
    '{nama}', case when p_name = upper(p_name) then initcap(lower(p_name)) else p_name end),
    '{produk}', coalesce(nullif(trim(p_product), ''), 'produk yang kami rekomendasikan')),
    '{cara_pakai}', coalesce(nullif(trim(p_usage), ''), 'ikuti petunjuk pada kemasan, dan tanyakan ke kami bila ragu')),
    '{tanggal_cek}', 'kunjungan terakhir'),
    '{ringkasan_kulit}', 'kami siap membantu merawat kulit Kakak'),
    '{link_formulir}', '')
$$;

/** Planned follow-ups for one store sale. p_max_age: only sales this recent (the trigger: new sales; backfill: longer). */
create or replace function public.create_auto_followups(p_order_id uuid, p_max_age interval default interval '3 days') returns int
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders; c public.customers; r record; n int := 0; due date; assignee uuid;
  products text; usage text; top_product uuid;
begin
  select * into o from public.orders where id = p_order_id;
  if o.id is null or o.status <> 'COMPLETED' or o.customer_id is null or not (o.channel = any (public.focus_channels()))
     or o.ordered_at < now() - p_max_age then return 0; end if;
  select * into c from public.customers where id = o.customer_id;
  if c.do_not_contact or c.phone_status <> 'valid' then return 0; end if; -- nobody to message on WhatsApp
  assignee := (select s.profile_id from public.jubelio_salesmen s where s.salesman_id = o.salesman_id);

  for r in select fr.*, t.body from public.followup_rules fr left join public.message_templates t on t.id = fr.template_id
           where fr.is_active and fr.auto_create and fr.trigger = 'purchase'
             and (fr.product_id is null or exists (select 1 from public.order_items i where i.order_id = o.id and i.product_id = fr.product_id))
  loop
    due := (o.ordered_at at time zone 'Asia/Jakarta')::date + r.days_after;
    continue when due < public.wib_today();
    continue when exists (select 1 from public.followups f where f.followup_rule_id = r.id and f.source_order_id = o.id);
    -- a newer sale was already handled for this rule: this older one gets nothing
    continue when exists (select 1 from public.followups f join public.orders o2 on o2.id = f.source_order_id
                          where f.followup_rule_id = r.id and f.customer_id = o.customer_id and o2.ordered_at > o.ordered_at);
    select coalesce((select p.name from public.products p where p.id = r.product_id), public.list_id(array(
             select x.product_name from (select distinct on (i.product_name) i.product_name, i.unit_price from public.order_items i
                                         where i.order_id = o.id and not i.is_free_gift order by i.product_name, i.unit_price desc) x
             order by x.unit_price desc, x.product_name))),
           (select string_agg(p.name || ': ' || p.usage_note, E'\n' order by p.name) from public.products p
             where p.usage_note is not null and (r.product_id is null or p.id = r.product_id)
               and p.id in (select i.product_id from public.order_items i where i.order_id = o.id and not i.is_free_gift)),
           coalesce(r.product_id, (select i.product_id from public.order_items i where i.order_id = o.id and not i.is_free_gift
                                   order by i.unit_price desc limit 1))
      into products, usage, top_product;
    -- the newer sale replaces the customer's older planned auto follow-up of the same rule
    update public.followups set status = 'cancelled', note = coalesce(note || ' · ', '') || 'Diganti pembelian ' || o.order_no
    where customer_id = o.customer_id and followup_rule_id = r.id and status = 'planned' and created_by is null and source_order_id <> o.id;
    insert into public.followups (customer_id, product_id, product_text, template_id, message_text, planned_date, kind,
                                  followup_rule_id, source_order_id, assigned_to, note)
    values (o.customer_id, top_product, case when r.product_id is null then products end, r.template_id,
            case when r.body is not null then public.render_message(r.body, c.display_name, products, usage) end,
            due, 'rule', r.id, o.id, assignee, 'Otomatis dari penjualan ' || o.order_no);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.create_auto_followups(uuid, interval) from public, anon, authenticated;
grant execute on function public.create_auto_followups(uuid, interval) to service_role;

-- deferred to the end of the transaction: the sync writes the order first and its items right after
create or replace function public.orders_auto_followups() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform public.create_auto_followups(new.id);
  exception when others then
    raise warning 'auto follow-up for order % failed: %', new.id, sqlerrm; -- never break the sync
  end;
  return null;
end $$;
create constraint trigger orders_auto_followups after insert or update of status, customer_id on public.orders
  deferrable initially deferred for each row
  when (new.status = 'COMPLETED' and new.customer_id is not null)
  execute function public.orders_auto_followups();

-- sales of the last days whose follow-up day is still ahead get theirs now (oldest first, so newer ones replace)
do $$
declare x record;
begin
  for x in select o.id from public.orders o
           where o.channel = any (public.focus_channels()) and o.status = 'COMPLETED' and o.customer_id is not null
             and o.ordered_at > now() - interval '60 days'
           order by o.ordered_at
  loop
    perform public.create_auto_followups(x.id, interval '60 days');
  end loop;
end $$;

-- a BA's due follow-ups include the automatic ones assigned to them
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
    where f.status = 'planned' and f.planned_date <= today and (not p_mine or f.created_by = me or f.assigned_to = me)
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

CREATE OR REPLACE FUNCTION public.followup_activity(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      join public.profiles p on p.id = coalesce(f.assigned_to, f.created_by) -- automatic ones count for the BA they belong to
      left join public.followup_attribution a on a.followup_id = f.id
      where (f.created_at >= t0 and f.created_at < t1) or (f.sent_at >= t0 and f.sent_at < t1)
         or (f.replied_at >= t0 and f.replied_at < t1) or (f.closed_at >= t0 and f.closed_at < t1)
      group by p.id
    ) x), '[]');
end $function$;
