// FR-S2: "Sync Sekarang" button (admin and super admin). Creates a manual run and hands it to the background function.
import { caller, fail, json, kickRun, serviceClient, startRun } from '../lib/server.ts';

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return fail(405, 'Metode tidak didukung');
  const sb = serviceClient();
  const me = await caller(sb, req, ['admin', 'super_admin']); // "Sync Sekarang": admin and up
  if (!me) return fail(403, 'Hanya admin dan super admin yang boleh menjalankan sync');

  const run = await startRun(sb, 'manual', me.id);
  if ('conflict' in run) return fail(409, 'Sync sedang berjalan. Tunggu sampai selesai.');
  try {
    await kickRun(sb, new URL(req.url).origin, run.id);
  } catch {
    return fail(502, 'Proses sync gagal dimulai. Coba lagi beberapa saat lagi.');
  }
  return json(202, { id: run.id });
};
