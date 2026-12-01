// Jubelio → Supabase sync engine (PRD §5.1, FR-S2…S5). One call = one "step" that works page by page until
// the deadline, persisting progress after every page, so the background function can re-invoke itself (FR-S3)
// and a crashed run can be resumed. Everything it writes is an idempotent upsert (PRD §13 rule 5).
//
// Phases per full run: products (full) → contacts (full; no change filter exists) → contact details (store customers
// only: registration date, birthday, gender; refreshed weekly) → orders → new contacts.
// Light run (hourly during store hours): orders (15-minute overlap) → new contacts (read one by one), nothing else.
// Orders: failed details from earlier runs first, then POS orders read with an older mapping are re-read once
// (ORDER_DETAIL_VERSION), then a one-off backfill ordered by salesorder_id (immutable, so paging cannot skip rows
// while data changes), then incremental runs by last_modified with a keyset cursor (lastModifiedSince is inclusive)
// and a 1-day overlap. Orders whose detail fails are kept in a retry list for the next run instead of being lost.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JubelioApi, Page } from './jubelio.ts';
import { contactRowFromDetail, mapContactDetail, mapContact, mapOrder, mapProducts, ORDER_DETAIL_VERSION, type OrderRow } from '../../src/domain/jubelio-map.ts';

export const PAGE_SIZE = 100;
const DAY = 86_400_000;
const LIGHT_OVERLAP = 15 * 60_000;
const MAX_ERRORS = 10;
const MAX_RETRY_IDS = 500;

type Counts = { new: number; changed: number };
export interface RunStats {
  /** full = nightly/manual; light = hourly in store hours (orders + new contacts only) */
  mode: 'full' | 'light';
  phase: 'products' | 'contacts' | 'contact_details' | 'orders' | 'new_contacts' | 'done';
  new_contacts: { read: number; failed: number[] };
  products: Counts;
  contacts: Counts & { customers_new: number; page: number; pages: number | null };
  contact_details: { read: number; failed: number };
  orders: Counts & { items: number; failed: number; mode: 'refresh' | 'backfill' | 'incremental' | null; page: number; pages: number | null };
  /** incremental keyset position: rows with last_modified < since are done; `seen` = ids already done at `since` */
  incremental: { since: string; page: number; seen: number[] } | null;
  errors: string[];
}

interface OrdersCursor {
  last_modified_at: string | null;
  state: { backfill_done?: boolean; backfill_page?: number; backfill_started_at?: string; retry_ids?: number[] };
}

export interface SyncDeps {
  db: SupabaseClient;
  api: JubelioApi;
  /** epoch ms after which the step stops at the next page boundary */
  deadline: number;
  /** optional ISO date: backfill only orders transacted from this date (env BACKFILL_FROM) */
  backfillFrom?: string;
  concurrency?: number;
  /** rows per API page (tests use small pages) */
  pageSize?: number;
  /** tests only: limit the contact-details and POS-refresh phases to these id ranges (the local DB holds real data) */
  scope?: { contacts: [number, number]; orders: [number, number] };
  now?: () => number;
}

export function emptyStats(mode: RunStats['mode'] = 'full'): RunStats {
  return {
    mode,
    phase: mode === 'light' ? 'orders' : 'products',
    new_contacts: { read: 0, failed: [] },
    products: { new: 0, changed: 0 },
    contacts: { new: 0, changed: 0, customers_new: 0, page: 1, pages: null },
    contact_details: { read: 0, failed: 0 },
    orders: { new: 0, changed: 0, items: 0, failed: 0, mode: null, page: 0, pages: null },
    incremental: null,
    errors: [],
  };
}

const add = (into: Record<string, any>, from: Record<string, any>) => {
  for (const [k, v] of Object.entries(from)) if (typeof v === 'number' && typeof into[k] === 'number') into[k] += v;
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const TRANSIENT = /fetch failed|network|timed? ?out|ECONNRESET|socket|Bad Gateway|Service Unavailable|Gateway Time/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs a Supabase call, retrying transient network errors (every write here is idempotent, so retries are safe). */
async function dbCall<T extends { error: { message: string } | null }>(label: string, fn: () => PromiseLike<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fn();
    if (!res.error) return res;
    if (!TRANSIENT.test(res.error.message) || attempt >= 4) throw new Error(`${label}: ${res.error.message}`);
    await sleep(1000 * 2 ** attempt);
  }
}

async function rpc(db: SupabaseClient, fn: string, rows: unknown[]): Promise<Record<string, number>> {
  if (!rows.length) return {};
  const { data } = await dbCall(fn, () => db.rpc(fn, { rows }));
  return data as Record<string, number>;
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/**
 * Runs one step of sync run `runId`. Returns 'continue' when the deadline stopped it early (caller re-invokes),
 * 'done' when the run finished (succeeded or failed) or is not runnable.
 */
export async function syncStep(runId: string, deps: SyncDeps): Promise<'done' | 'continue'> {
  const { db, api } = deps;
  const now = deps.now ?? Date.now;
  const concurrency = deps.concurrency ?? 4; // Jubelio answers bursts with 429
  const PS = deps.pageSize ?? PAGE_SIZE;

  const { data: run } = await dbCall('sync_runs', () => db.from('sync_runs').select('status, stats').eq('id', runId).maybeSingle());
  if (!run || !['queued', 'running'].includes(run.status)) return 'done';
  const st: RunStats = { ...emptyStats(), ...(run.stats ?? {}) };

  const save = async (extra: Record<string, unknown> = {}) => {
    await dbCall('sync_runs', () => db.from('sync_runs')
      .update({ stats: st, heartbeat_at: new Date(now()).toISOString(), ...extra }).eq('id', runId));
  };
  const noteError = (text: string) => { if (st.errors.length < MAX_ERRORS) st.errors.push(text); };

  const { data: curRow } = await dbCall('sync_cursors', () =>
    db.from('sync_cursors').select('last_modified_at, state').eq('source', 'orders').maybeSingle());
  const cursor: OrdersCursor = { last_modified_at: curRow?.last_modified_at ?? null, state: curRow?.state ?? {} };
  const saveCursor = async () => {
    await dbCall('sync_cursors', () => db.from('sync_cursors').upsert({
      source: 'orders', last_modified_at: cursor.last_modified_at, state: cursor.state, updated_at: new Date(now()).toISOString(),
    }));
  };

  /** Fetches details and upserts; failed details go to the retry list. Returns the failed order ids. */
  const upsertOrders = async (list: any[]): Promise<number[]> => {
    const results = await mapLimit(list, concurrency, async (o) => {
      try { return mapOrder(o, await api.get(`/sales/orders/${o.salesorder_id}`)); }
      catch (e) { return { failedId: Number(o.salesorder_id), error: msg(e) }; }
    });
    const rows = results.filter((r): r is OrderRow => 'jubelio_order_id' in r);
    const failed = results.filter((r): r is { failedId: number; error: string } => 'failedId' in r);
    add(st.orders, await rpc(db, 'sync_upsert_orders', rows));
    if (failed.length) {
      st.orders.failed += failed.length;
      failed.slice(0, 3).forEach((f) => noteError(`Order ${f.failedId}: ${f.error}`));
      const retry = new Set(cursor.state.retry_ids ?? []);
      failed.forEach((f) => retry.add(f.failedId));
      cursor.state.retry_ids = [...retry].slice(-MAX_RETRY_IDS);
    }
    return failed.map((f) => f.failedId);
  };

  const steps = {
    /** Contacts that orders point to but that are not stored yet (made at the counter today): read them by id. */
    async newContactsPage() {
      const { data: ids } = await dbCall('sync_missing_contacts', () => db.rpc('sync_missing_contacts', {
        p_limit: PS, p_exclude: st.new_contacts.failed, p_min: deps.scope?.contacts[0] ?? null, p_max: deps.scope?.contacts[1] ?? null,
      }));
      const list = (ids ?? []) as number[];
      if (!list.length) { st.phase = 'done'; return; }
      const details = await mapLimit(list, concurrency, async (id) => {
        try { return await api.get<any>(`/contacts/${id}`); }
        catch (e) { st.new_contacts.failed.push(id); noteError(`Kontak baru ${id}: ${msg(e)}`); return null; }
      });
      const ok = details.filter(Boolean);
      add(st.contacts, await rpc(db, 'sync_upsert_contacts', ok.map((c) => mapContact(contactRowFromDetail(c)))));
      await rpc(db, 'sync_contact_details', ok.map(mapContactDetail));
      st.new_contacts.read += ok.length;
      if (list.length < PS) st.phase = 'done';
    },

    async products() {
      for (let page = 1; ; page++) {
        const res = await api.get<Page<any>>(`/inventory/items/?page=${page}&pageSize=${PS}`);
        add(st.products, await rpc(db, 'sync_upsert_products', mapProducts(res.data ?? [])));
        if ((res.data ?? []).length < PS) break;
      }
      st.phase = 'contacts';
    },

    async contactsPage() {
      const page = st.contacts.page;
      const res = await api.get<Page<any>>(`/contacts/customers/?sortBy=contact_id&sortDirection=ASC&page=${page}&pageSize=${PS}`);
      const rows = (res.data ?? []).map(mapContact);
      add(st.contacts, await rpc(db, 'sync_upsert_contacts', rows));
      st.contacts.pages = Math.ceil((res.totalCount ?? 0) / PS) || page;
      if (rows.length < PS) st.phase = 'contact_details';
      else st.contacts.page = page + 1;
    },

    async contactDetailsPage() {
      const { data: ids } = await dbCall('sync_contacts_needing_details', () => db.rpc('sync_contacts_needing_details',
        { p_limit: PS, p_min: deps.scope?.contacts[0] ?? null, p_max: deps.scope?.contacts[1] ?? null }));
      const list = (ids ?? []) as number[];
      if (!list.length) { st.phase = 'orders'; return; }
      const rows = await mapLimit(list, concurrency, async (id) => {
        try { return mapContactDetail(await api.get(`/contacts/${id}`)); }
        catch (e) { st.contact_details.failed++; noteError(`Kontak ${id}: ${msg(e)}`); return { jubelio_contact_id: id, failed: true }; }
      });
      await rpc(db, 'sync_contact_details', rows);
      st.contact_details.read += rows.filter((r) => !('failed' in r)).length;
      if (list.length < PS) st.phase = 'orders';
    },

    async ordersPage() {
      // 1. orders whose detail failed in an earlier run
      if (cursor.state.retry_ids?.length && st.orders.mode === null) {
        const ids = cursor.state.retry_ids;
        cursor.state.retry_ids = [];
        await upsertOrders(ids.map((salesorder_id) => ({ salesorder_id })))
          .catch((e) => { cursor.state.retry_ids = ids; throw e; });
        await saveCursor();
      }

      // 2. POS orders stored by an older mapping are re-read once (salesman, cashier, payments, gifts…)
      const skip = cursor.state.retry_ids ?? [];
      let stale = db.from('orders').select('jubelio_order_id').eq('channel', 'pos').lt('detail_version', ORDER_DETAIL_VERSION);
      if (skip.length) stale = stale.not('jubelio_order_id', 'in', `(${skip.join(',')})`);
      if (deps.scope) stale = stale.gte('jubelio_order_id', deps.scope.orders[0]).lte('jubelio_order_id', deps.scope.orders[1]);
      const { data: staleRows } = await dbCall('orders', () => stale.order('jubelio_order_id').limit(PS));
      if (staleRows?.length) {
        st.orders.mode = 'refresh';
        const failedIds = await upsertOrders(staleRows.map((r) => ({ salesorder_id: r.jubelio_order_id })));
        // never pick a failing order again in this phase; the retry list re-reads it next run
        if (failedIds.length) {
          await dbCall('orders', () => db.from('orders').update({ detail_version: ORDER_DETAIL_VERSION }).in('jubelio_order_id', failedIds));
        }
        st.orders.page += 1;
        await saveCursor();
        return;
      }

      // 3. one-off backfill by immutable salesorder_id
      if (!cursor.state.backfill_done) {
        st.orders.mode = 'backfill';
        const page = cursor.state.backfill_page ?? 1;
        cursor.state.backfill_started_at ??= new Date(now()).toISOString();
        const from = deps.backfillFrom ? `&transactionDateFrom=${encodeURIComponent(new Date(deps.backfillFrom).toISOString())}` : '';
        const res = await api.get<Page<any>>(`/sales/orders/?sortBy=salesorder_id&sortDirection=ASC&page=${page}&pageSize=${PS}${from}`);
        const list = res.data ?? [];
        await upsertOrders(list);
        st.orders.page = page;
        st.orders.pages = Math.ceil((res.totalCount ?? 0) / PS) || page;
        if (list.length < PS) {
          // everything modified since the backfill began is picked up by the incremental pass that follows
          cursor.last_modified_at = cursor.state.backfill_started_at;
          cursor.state = { backfill_done: true, retry_ids: cursor.state.retry_ids };
        } else {
          cursor.state.backfill_page = page + 1;
        }
        await saveCursor();
        return;
      }

      // 4. incremental keyset over last_modified (inclusive)
      st.orders.mode = 'incremental';
      st.incremental ??= {
        since: new Date((cursor.last_modified_at ? Date.parse(cursor.last_modified_at) : now()) - (st.mode === 'light' ? LIGHT_OVERLAP : DAY)).toISOString(),
        page: 1, seen: [],
      };
      const inc = st.incremental;
      const res = await api.get<Page<any>>(`/sales/orders/?lastModifiedSince=${encodeURIComponent(inc.since)}&sortBy=last_modified&sortDirection=ASC&page=${inc.page}&pageSize=${PS}`);
      const list = res.data ?? [];
      const seen = new Set(inc.seen);
      await upsertOrders(list.filter((o) => !seen.has(Number(o.salesorder_id))));
      st.orders.page += 1;
      st.orders.pages = null;

      // the cursor only ever moves forward, to a timestamp below which everything is stored
      const advance = (ts: string) => {
        if (!cursor.last_modified_at || Date.parse(ts) > Date.parse(cursor.last_modified_at)) cursor.last_modified_at = ts;
      };
      const last = list.at(-1)?.last_modified as string | undefined;
      if (list.length < PS) {
        if (last) advance(last);
        st.phase = 'new_contacts';
      } else if (last && Date.parse(last) > Date.parse(inc.since)) {
        st.incremental = { since: last, page: 1, seen: list.filter((o) => o.last_modified === last).map((o) => Number(o.salesorder_id)) };
        advance(last);
      } else {
        // a whole page shares one timestamp: fall back to paging within it
        st.incremental = { since: inc.since, page: inc.page + 1, seen: [...seen, ...list.map((o) => Number(o.salesorder_id))] };
      }
      await saveCursor();
    },
  };

  try {
    await save({ status: 'running' });
    while (st.phase !== 'done') {
      if (now() >= deps.deadline) { await save(); return 'continue'; }
      if (st.phase === 'products') await steps.products();
      else if (st.phase === 'contacts') await steps.contactsPage();
      else if (st.phase === 'contact_details') await steps.contactDetailsPage();
      else if (st.phase === 'new_contacts') await steps.newContactsPage();
      else await steps.ordersPage();
      await save();
    }
    await save({ status: 'succeeded', finished_at: new Date(now()).toISOString() });
    return 'done';
  } catch (e) {
    noteError(msg(e));
    await save({ status: 'failed', finished_at: new Date(now()).toISOString(), error_text: msg(e) }).catch(() => {});
    return 'done';
  }
}
