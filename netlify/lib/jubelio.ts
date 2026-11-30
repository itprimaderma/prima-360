// Jubelio legacy API client (PRD §5.1). Server-side only: credentials come from env vars.
// - POST /login → token; header `authorization: <token>` (no "Bearer").
// - Bad credentials answer HTTP 500, so login is NEVER retried (repeated failures could lock the account).
// - Reads retry with backoff on network errors, 408/425/429 and 5xx (FR-S4); a 401 triggers one fresh login.

export interface Page<T> { data: T[]; totalCount: number }

export interface JubelioApi {
  get<T = any>(path: string): Promise<T>;
}

const BASE = 'https://api2.jubelio.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Warm function instances reuse the token between invocations.
let cachedToken: string | null = null;
// Jubelio rate-limits bursts (HTTP 429 seen during the M2 backfill). A 429 pauses ALL requests of this
// instance until `cooldownUntil`, so concurrent workers back off together instead of hammering.
let cooldownUntil = 0;
const MAX_ATTEMPTS = 7; // waits 1+2+4+8+16+30 s ≈ 1 min before giving up (the order then goes to the retry list)

export class JubelioError extends Error {}

export class Jubelio implements JubelioApi {
  constructor(private email: string, private password: string, private base = BASE) {}

  static fromEnv(): Jubelio {
    const { JUBELIO_EMAIL, JUBELIO_PASSWORD } = process.env;
    if (!JUBELIO_EMAIL || !JUBELIO_PASSWORD) throw new JubelioError('JUBELIO_EMAIL / JUBELIO_PASSWORD belum diatur');
    return new Jubelio(JUBELIO_EMAIL, JUBELIO_PASSWORD);
  }

  private async login(): Promise<string> {
    const res = await fetch(`${this.base}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.token) {
      throw new JubelioError(`Login Jubelio gagal (HTTP ${res.status}${body?.code ? `: ${body.code}` : ''}). Periksa JUBELIO_EMAIL / JUBELIO_PASSWORD.`);
    }
    cachedToken = body.token as string;
    return cachedToken;
  }

  async get<T = any>(path: string): Promise<T> {
    let token = cachedToken ?? (await this.login());
    let relogged = false;
    for (let attempt = 0; ; attempt++) {
      let status = 0, retryAfterMs = 0;
      const wait = cooldownUntil - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        const res = await fetch(this.base + path, {
          headers: { accept: 'application/json', authorization: token },
          signal: AbortSignal.timeout(30_000),
        });
        status = res.status;
        if (res.ok) return (await res.json()) as T;
        if (status === 401 && !relogged) { relogged = true; token = await this.login(); attempt--; continue; }
        if (status === 429) retryAfterMs = Number(res.headers.get('retry-after')) * 1000 || 0;
        // 408 (Jubelio request timeout, seen in the M2 backfill), 425 and 429 are temporary like 5xx
        if (![408, 425, 429].includes(status) && status < 500) {
          throw new JubelioError(`Jubelio ${path.split('?')[0]}: HTTP ${status}`);
        }
      } catch (e) {
        if (e instanceof JubelioError) throw e;
        // network error / timeout: retried below
      }
      if (attempt >= MAX_ATTEMPTS - 1) {
        throw new JubelioError(`Jubelio ${path.split('?')[0]}: gagal setelah ${MAX_ATTEMPTS} percobaan (HTTP ${status || 'jaringan'})`);
      }
      const backoff = Math.max(retryAfterMs, Math.min(30_000, 1000 * 2 ** attempt));
      if (status === 429) cooldownUntil = Math.max(cooldownUntil, Date.now() + backoff);
      await sleep(backoff);
    }
  }
}
