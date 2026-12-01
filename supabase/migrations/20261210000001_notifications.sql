-- Notifications (Dec 2026): a bell in the top bar. Items are derived from live data (always current: a follow-up that
-- was sent disappears by itself); only "when did I last open the bell" is stored, to tell unread from read.
--   overdue follow-ups   BA: own (created or assigned) · supervisor and up: all
--   new QR form entries  staff (BA and up)
--   LineVu to review     staff
--   failed Jubelio sync  admin, super admin, developer

create table public.notification_state (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.notification_state enable row level security; -- only through the functions below
grant all on public.notification_state to service_role;

create or replace function public.my_notifications() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  role text := public.my_role();
  staff boolean := role in ('ba', 'supervisor', 'admin', 'super_admin');
  today date := public.wib_today();
  seen timestamptz;
  out jsonb;
begin
  if role is null then raise exception 'Tidak berwenang' using errcode = '42501'; end if;
  seen := coalesce((select s.seen_at from public.notification_state s where s.user_id = me), '-infinity'::timestamptz);
  with items as (
    select 'followup:' || f.id as id, 'overdue_followup' as kind,
           ((f.planned_date + 1)::timestamp at time zone 'Asia/Jakarta') as at,
           'Follow up terlambat: ' || c.display_name as title,
           'Direncanakan ' || to_char(f.planned_date, 'DD-MM-YYYY') || coalesce(' · ' || coalesce(p.name, f.product_text), '') as body,
           '/pelanggan/' || c.id as link
    from public.followups f
    join public.customers c on c.id = f.customer_id
    left join public.products p on p.id = f.product_id
    where staff and f.status = 'planned' and f.planned_date < today
      and (role <> 'ba' or f.created_by = me or f.assigned_to = me)
    union all
    select 'form:' || s.id, 'form', s.created_at, 'Isian formulir QR: ' || s.full_name,
           case when s.wa_consent then 'Setuju dihubungi lewat WhatsApp' else 'Perlu dimasukkan ke Jubelio' end, '/isian-qr'
    from public.customer_submissions s
    where staff and s.status = 'pending'
    union all
    select 'review:' || a.id, 'review', a.created_at, 'Hasil LineVu perlu ditautkan: ' || a.linevu_name,
           'Cek kulit ' || to_char(a.measured_at, 'DD-MM-YYYY'), '/review'
    from public.skin_analyses a
    where staff and a.link_status = 'unlinked'
    union all
    select 'sync:' || r.id, 'sync_failed', coalesce(r.finished_at, r.started_at), 'Sinkronisasi Jubelio gagal',
           left(coalesce(r.error_text, 'Lihat halaman Sinkronisasi'), 200), '/sinkronisasi'
    from public.sync_runs r
    where role in ('admin', 'super_admin', 'developer') and r.status = 'failed' and r.started_at > now() - interval '2 days'
      and not exists (select 1 from public.sync_runs r2 where r2.status = 'succeeded' and r2.started_at > r.started_at)
  )
  select jsonb_build_object(
    'seen_at', case when seen = '-infinity' then null else seen end,
    'unread', (select count(*) from items where at > seen),
    'total', (select count(*) from items),
    'items', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('unread', x.at > seen) order by x.at desc)
                       from (select * from items order by at desc limit 30) x), '[]'))
  into out;
  return out;
end $$;

/** Opening the bell marks everything up to now as read. */
create or replace function public.mark_notifications_seen() returns void
language sql security definer set search_path = '' as $$
  insert into public.notification_state (user_id, seen_at) select auth.uid(), now() where public.my_role() is not null
  on conflict (user_id) do update set seen_at = excluded.seen_at
$$;

revoke all on function public.my_notifications(), public.mark_notifications_seen() from public, anon;
grant execute on function public.my_notifications(), public.mark_notifications_seen() to authenticated;
