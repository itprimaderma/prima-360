-- Security hardening (Dec 2026). Supabase's default privileges give every NEW table full rights to anon (including
-- TRUNCATE, which RLS does not cover) and every NEW function EXECUTE for PUBLIC/anon. RLS already kept the data
-- closed, but the rule here is simpler: without a login you may call exactly one thing, the public QR form.
-- supabase/tests/security.test.ts keeps it that way for every future migration.

-- tables, views, sequences: nothing for anon; signed-in users never need TRUNCATE / TRIGGER / REFERENCES
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;

-- functions: no EXECUTE for PUBLIC or anon, except the customer form behind the QR code
revoke execute on all functions in schema public from public, anon;
grant execute on function public.submit_customer_form(text, text, text, date, text, text, boolean, text) to anon;
-- internal helpers that only run inside the database (triggers, definer functions)
revoke execute on function public.orders_auto_followups(), public.render_message(text, text, text, text) from authenticated;

-- the same for objects created by later migrations
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;
-- PostgreSQL's built-in "EXECUTE for PUBLIC on new functions" can only be revoked globally (not per schema)
alter default privileges for role postgres revoke execute on functions from public;

/** What a security reviewer checks first; every list must stay empty (anon_functions: only the QR form).
    Service role only: used by supabase/tests/security.test.ts and the daily health check. */
create or replace function public.security_report() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'anon_functions', coalesce((select jsonb_agg(p.proname order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'EXECUTE')), '[]'),
    'anon_tables', coalesce((select jsonb_agg(distinct c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                             where n.nspname = 'public' and c.relkind in ('r', 'v', 'm')
                               and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
                                    or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE')
                                    or has_table_privilege('anon', c.oid, 'TRUNCATE'))), '[]'),
    'authenticated_truncate', coalesce((select jsonb_agg(c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'TRUNCATE')), '[]'),
    'tables_without_rls', coalesce((select jsonb_agg(c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), '[]'),
    'definer_without_search_path', coalesce((select jsonb_agg(p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                             where n.nspname = 'public' and p.prosecdef
                                               and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')), '[]'),
    'public_buckets', coalesce((select jsonb_agg(b.id) from storage.buckets b where b.public), '[]'))
$$;
revoke all on function public.security_report() from public, anon, authenticated;
grant execute on function public.security_report() to service_role;
