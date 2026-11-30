// Sprint 1 (4): light sync every hour during store hours, 09:00–18:00 WIB (Netlify cron is UTC: 02–11).
// Only changed orders (15-minute overlap) and contacts created today; the full sync stays at 02:00 WIB.
// Skips quietly when another sync is running. Runs on published production deploys only.
import type { Config, Context } from '@netlify/functions';
import { kickRun, serviceClient, startRun } from '../lib/server.ts';

export default async (_req: Request, context: Context) => {
  const sb = serviceClient();
  const run = await startRun(sb, 'hourly', null);
  if ('conflict' in run) return;
  const origin = context.site?.url ?? process.env.URL;
  if (!origin) throw new Error('URL situs tidak diketahui');
  await kickRun(sb, origin, run.id);
};

export const config: Config = { schedule: '0 2-11 * * *' };
