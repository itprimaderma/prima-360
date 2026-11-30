// FR-S1: daily sync at 02:00 WIB (Netlify cron runs in UTC). Scheduled functions get 30 s, so this only
// queues a run and hands it to the background function. Runs on published production deploys only.
import type { Config, Context } from '@netlify/functions';
import { kickRun, serviceClient, startRun } from '../lib/server.ts';

export default async (_req: Request, context: Context) => {
  const sb = serviceClient();
  const run = await startRun(sb, 'scheduled', null);
  if ('conflict' in run) return; // a manual sync is already running
  const origin = context.site?.url ?? process.env.URL;
  if (!origin) throw new Error('URL situs tidak diketahui');
  await kickRun(sb, origin, run.id);
};

export const config: Config = { schedule: '0 19 * * *' };
