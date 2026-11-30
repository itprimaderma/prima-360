-- Sprint 1 (4): light hourly sync during store hours (09:00–18:00 WIB): changed orders + contacts that are new today.

alter table public.sync_runs drop constraint sync_runs_trigger_check;
alter table public.sync_runs add constraint sync_runs_trigger_check check (trigger in ('scheduled', 'manual', 'hourly'));

/**
 * Contacts referenced by orders but not stored yet (created at the counter after the last full contact read).
 * Erased people (FR-X3) and ids in p_exclude (failed earlier in this run) are skipped. p_min/p_max: tests only.
 */
create or replace function public.sync_missing_contacts(p_limit int, p_exclude bigint[] default '{}',
                                                        p_min bigint default null, p_max bigint default null)
returns setof bigint
language sql stable set search_path = '' as $$
  select distinct o.jubelio_contact_id from public.orders o
  where o.jubelio_contact_id > 0
    and (p_min is null or o.jubelio_contact_id >= p_min) and (p_max is null or o.jubelio_contact_id <= p_max)
    and not (o.jubelio_contact_id = any (p_exclude))
    and not exists (select 1 from public.jubelio_contacts jc where jc.jubelio_contact_id = o.jubelio_contact_id)
    and not exists (select 1 from public.erased_contacts e where e.jubelio_contact_id = o.jubelio_contact_id)
  limit p_limit
$$;
revoke all on function public.sync_missing_contacts(int, bigint[], bigint, bigint) from public, anon, authenticated;
grant execute on function public.sync_missing_contacts(int, bigint[], bigint, bigint) to service_role;
