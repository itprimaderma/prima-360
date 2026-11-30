// FR-S2/S3: runs a sync step for up to ~12 of the 15 background minutes, then re-invokes itself to continue.
// Payload is only { run_id, key, hop } (background payloads are capped at 256 KB); all state lives in the DB.
import type { Config } from '@netlify/functions';
import { Jubelio } from '../lib/jubelio.ts';
import { syncStep } from '../lib/sync.ts';
import { kickRun, serviceClient, validSyncKey } from '../lib/server.ts';

const BUDGET_MS = 12 * 60_000;
const MAX_HOPS = 20; // ~4 hours of work; a full backfill needs 2–3 hops

export default async (req: Request) => {
  const body = await req.json().catch(() => ({}));
  const { run_id, key } = body as { run_id?: string; key?: string };
  const hop = Number(body.hop ?? 0);
  if (!validSyncKey(run_id, key)) return new Response('forbidden', { status: 403 });

  const db = serviceClient();
  const failRun = (error_text: string) =>
    db.from('sync_runs').update({ status: 'failed', finished_at: new Date().toISOString(), error_text }).eq('id', run_id!);

  let api: Jubelio;
  try { api = Jubelio.fromEnv(); } catch (e) { await failRun(String((e as Error).message)); return new Response(null, { status: 500 }); }

  const result = await syncStep(run_id!, {
    db, api,
    deadline: Date.now() + BUDGET_MS,
    backfillFrom: process.env.BACKFILL_FROM || undefined,
  });
  if (result === 'continue') {
    if (hop + 1 >= MAX_HOPS) await failRun(`Dihentikan setelah ${MAX_HOPS} sambungan; sync berikutnya melanjutkan dari posisi terakhir`);
    else await kickRun(db, new URL(req.url).origin, run_id!, hop + 1).catch(() => {});
  }
  return new Response(null, { status: 202 });
};

export const config: Config = { background: true };
