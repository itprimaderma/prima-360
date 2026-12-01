// F20: rules for the daily health check (scripts/ops/health-check.ts). Pure, so they are unit-tested.
export interface RunRow { trigger: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; started_at: string; finished_at: string | null; heartbeat_at: string | null; error_text: string | null }
export interface Health { ok: boolean; problems: string[]; notes: string[] }

const H = 3600_000;

/** `runs` newest first (about the last 30); `errors24h` = rows in client_errors from the last 24 hours. */
export function evaluateHealth(runs: RunRow[], errors24h: number, now = Date.now()): Health {
  const problems: string[] = [], notes: string[] = [];
  const lastOk = runs.find((r) => r.status === 'succeeded');
  if (!lastOk) problems.push('Belum ada sinkronisasi Jubelio yang berhasil dalam catatan terakhir.');
  else {
    const age = (now - Date.parse(lastOk.finished_at ?? lastOk.started_at)) / H;
    if (age > 36) problems.push(`Sinkronisasi Jubelio terakhir yang berhasil ${Math.round(age)} jam lalu (batas 36 jam).`);
    else notes.push(`Sinkronisasi terakhir berhasil ${age < 1 ? 'kurang dari 1' : Math.round(age)} jam lalu (${lastOk.trigger}).`);
  }
  const active = runs.find((r) => r.status === 'running' || r.status === 'queued');
  if (active) {
    const beat = Date.parse(active.heartbeat_at ?? active.started_at);
    if (now - beat > 0.5 * H) problems.push(`Sinkronisasi (${active.trigger}) macet: tidak ada tanda hidup sejak ${Math.round((now - beat) / 60_000)} menit.`);
  }
  const finished = runs.filter((r) => r.status === 'succeeded' || r.status === 'failed');
  if (finished.length >= 3 && finished.slice(0, 3).every((r) => r.status === 'failed'))
    problems.push(`3 sinkronisasi terakhir gagal. Error terakhir: ${(finished[0].error_text ?? '—').slice(0, 300)}`);
  if (errors24h >= 25) problems.push(`${errors24h} error aplikasi dalam 24 jam terakhir (lihat Audit Log → Error aplikasi).`);
  else notes.push(`${errors24h} error aplikasi dalam 24 jam terakhir.`);
  return { ok: problems.length === 0, problems, notes };
}
