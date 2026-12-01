// M0(a) spike: READ-ONLY probe of the Jubelio API. Prints aggregates only (no names/phones).
// Raw samples go to fixtures-private/jubelio/ (git-ignored) for field mapping in M2.
//
// .env (git-ignored), one of:
//   legacy   : JUBELIO_EMAIL, JUBELIO_PASSWORD [, JUBELIO_LEGACY_BASE=https://api2.jubelio.com]
//   platform : JUBELIO_API_BASE, JUBELIO_ACCESS_TOKEN, JUBELIO_MERCHANT_ID   (App Platform / Open API)
// Optional: PROBE_PAGES (default 5), PROBE_DETAILS (default 30)
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { normalizePhone, type PhoneStatus } from '../../src/lib/phone.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const MODE = env.JUBELIO_API_BASE ? 'platform' : 'legacy';
const PAGES = Number(env.PROBE_PAGES ?? 5);
const DETAILS = Number(env.PROBE_DETAILS ?? 30);
const PAGE_SIZE = 100;
const OUT = 'fixtures-private/jubelio';
mkdirSync(OUT, { recursive: true });

// The legacy API is not publicly documented; these paths are best-known guesses and the probe reports what answers.
const PATHS = MODE === 'legacy'
  ? { base: env.JUBELIO_LEGACY_BASE ?? 'https://api2.jubelio.com', orders: '/sales/orders/?sortBy=last_modified&sortDirection=DESC', order: (id: string) => `/sales/orders/${id}`, contacts: '/contacts/customers/', products: '/inventory/items/', page: (p: number) => `page=${p}&pageSize=${PAGE_SIZE}` }
  : { base: env.JUBELIO_API_BASE!, orders: '/finance/sales-orders', order: (id: string) => `/finance/sales-orders/${id}`, contacts: '/finance/customer-contacts', products: '/catalog/products', page: (p: number) => `page=${p}&page_size=${PAGE_SIZE}` };

let headers: Record<string, string> = { accept: 'application/json' };
const timings: number[] = [];
const rateHeaders = new Set<string>();

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    const res = await fetch(PATHS.base + path, {
      method,
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    timings.push(performance.now() - t0);
    res.headers.forEach((_, k) => { if (/rate|retry-after|limit/i.test(k)) rateHeaders.add(k); });
    // retry reads only: repeating a failed login could lock the account (Jubelio answers bad credentials with HTTP 500)
    if (method === 'GET' && (res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = { _nonJson: text.slice(0, 200) }; }
    return { status: res.status, json };
  }
}

/** First array of objects in a response (envelopes differ between APIs). */
function rowsOf(json: any): any[] {
  if (Array.isArray(json)) return json;
  for (const k of ['data', 'items', 'rows', 'results']) {
    if (Array.isArray(json?.[k])) return json[k];
    if (Array.isArray(json?.[k]?.data)) return json[k].data;
  }
  return [];
}

function walk(o: any, fn: (key: string, v: any) => void) {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) { fn(k, v); if (v && typeof v === 'object') walk(v, fn); }
}

const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const top = (m: Map<string, number>, n = 12) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}:${v}`).join('  ');
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : '-');

function channelOf(row: any): string {
  return String(row.channel_name ?? row.channel ?? row.source_name ?? row.source ?? row.store_name ?? row.channel_id ?? '?');
}

/** Phone status per record: best status among all phone-like string fields (valid > masked > missing). */
function phoneStatus(row: any): { status: PhoneStatus; fields: string[] } {
  const found: { k: string; s: PhoneStatus }[] = [];
  walk(row, (k, v) => { if (/phone|mobile|handphone|^hp$|telp/i.test(k) && (typeof v === 'string' || v === null)) found.push({ k, s: normalizePhone(v).status }); });
  const s: PhoneStatus = found.some((f) => f.s === 'valid') ? 'valid' : found.some((f) => f.s === 'masked') ? 'masked' : 'missing';
  return { status: s, fields: [...new Set(found.map((f) => f.k))] };
}

function phoneReport(label: string, rows: any[]) {
  const byChannel = new Map<string, Record<PhoneStatus, number>>();
  const fields = new Set<string>();
  for (const r of rows) {
    const { status, fields: f } = phoneStatus(r);
    f.forEach((x) => fields.add(x));
    const ch = channelOf(r);
    const c = byChannel.get(ch) ?? { valid: 0, masked: 0, missing: 0 };
    c[status]++;
    byChannel.set(ch, c);
  }
  console.log(`  ${label}: phone fields [${[...fields].join(', ') || '—'}]`);
  for (const [ch, c] of byChannel) {
    const n = c.valid + c.masked + c.missing;
    console.log(`    ${ch.padEnd(18)} n=${String(n).padStart(4)}  valid ${pct(c.valid, n).padStart(4)}  masked ${pct(c.masked, n).padStart(4)}  missing ${pct(c.missing, n).padStart(4)}`);
  }
}

async function list(path: string, label: string): Promise<any[]> {
  const all: any[] = [];
  for (let p = 1; p <= PAGES; p++) {
    const sep = path.includes('?') ? '&' : '?';
    const { status, json } = await call('GET', `${path}${sep}${PATHS.page(p)}`);
    if (status !== 200) { console.log(`  ${label} page ${p}: HTTP ${status} ${JSON.stringify(json).slice(0, 160)}`); break; }
    const rows = rowsOf(json);
    if (p === 1) console.log(`  ${label}: envelope keys [${Object.keys(json ?? {}).join(', ')}], row keys [${Object.keys(rows[0] ?? {}).join(', ')}]`);
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  writeFileSync(`${OUT}/${label}.json`, JSON.stringify(all, null, 1));
  console.log(`  ${label}: ${all.length} rows fetched`);
  return all;
}

// ---- run ---------------------------------------------------------------------
console.log(`mode ${MODE}, base ${PATHS.base}`);
if (MODE === 'legacy') {
  if (!env.JUBELIO_EMAIL || !env.JUBELIO_PASSWORD) throw new Error('Set JUBELIO_EMAIL and JUBELIO_PASSWORD in .env');
  const { status, json } = await call('POST', '/login', { email: env.JUBELIO_EMAIL, password: env.JUBELIO_PASSWORD });
  const token = json?.token ?? json?.access_token ?? json?.data?.token;
  console.log(`login: HTTP ${status}, response keys [${Object.keys(json ?? {}).join(', ')}], token ${token ? 'received' : 'MISSING'}`);
  if (!token) console.log(`login error: ${json?.code ?? json?.message ?? '?'}`);
  if (!token) process.exit(1);
  headers = { ...headers, authorization: token };
} else {
  headers = { ...headers, authorization: `Bearer ${env.JUBELIO_ACCESS_TOKEN}`, 'x-jbl-merchant-id': env.JUBELIO_MERCHANT_ID ?? '' };
}

console.log('\n[orders]');
const orders = await list(PATHS.orders, 'orders');
const channels = new Map<string, number>(), statuses = new Map<string, number>();
let minDate = '9999', maxDate = '0000';
for (const o of orders) {
  count(channels, channelOf(o));
  walk(o, (k, v) => { if (/status|is_paid|is_canceled/i.test(k) && (typeof v === 'string' || typeof v === 'boolean')) count(statuses, `${k}=${v}`); });
  const d = String(o.transaction_date ?? o.created_date ?? o.created_at ?? '');
  if (d) { if (d < minDate) minDate = d; if (d > maxDate) maxDate = d; }
}
console.log(`  channels  ${top(channels)}`);
console.log(`  statuses  ${top(statuses, 20)}`);
console.log(`  date range ${minDate.slice(0, 10)} … ${maxDate.slice(0, 10)}`);
phoneReport('orders (list)', orders);

console.log('\n[order details]');
const details: any[] = [];
for (const o of orders.slice(0, DETAILS)) {
  const id = o.salesorder_id ?? o.id;
  if (id === undefined) break;
  const { status, json } = await call('GET', PATHS.order(String(id)));
  if (status !== 200) { console.log(`  detail ${id}: HTTP ${status}`); break; }
  details.push(json?.data && !Array.isArray(json.data) ? json.data : json);
}
writeFileSync(`${OUT}/order-details.json`, JSON.stringify(details, null, 1));
if (details.length) {
  console.log(`  ${details.length} details, keys [${Object.keys(details[0]).join(', ')}]`);
  const lines = details[0].lines ?? details[0].items ?? [];
  console.log(`  line keys [${Object.keys(lines[0] ?? {}).join(', ')}]`);
  phoneReport('orders (detail)', details);
}

console.log('\n[contacts]');
const contacts = await list(PATHS.contacts, 'contacts');
phoneReport('contacts', contacts);
const keyed = new Map<string, number>();
for (const c of contacts) { const p = normalizePhone(String(c.phone ?? c.mobile ?? '')); if (p.normalized) count(keyed, p.normalized); }
const shared = [...keyed.values()].filter((n) => n > 1).length;
console.log(`  distinct valid numbers ${keyed.size}, numbers shared by >1 contact ${shared}`);

console.log('\n[products]');
await list(PATHS.products, 'products');

timings.sort((a, b) => a - b);
console.log(`\nrequests ${timings.length}, median ${timings[timings.length >> 1]?.toFixed(0)} ms, p95 ${timings[Math.floor(timings.length * 0.95)]?.toFixed(0)} ms`);
console.log(`rate-limit headers seen: ${[...rateHeaders].join(', ') || 'none'}`);
console.log(`raw samples saved under ${OUT}/ (git-ignored)`);
