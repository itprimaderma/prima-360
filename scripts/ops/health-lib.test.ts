import { describe, it, expect } from 'vitest';
import { evaluateHealth, type RunRow } from './health-lib.ts';

const now = Date.parse('2026-12-01T05:00:00Z');
const ago = (h: number) => new Date(now - h * 3600_000).toISOString();
const run = (status: RunRow['status'], h: number, extra: Partial<RunRow> = {}): RunRow =>
  ({ trigger: 'hourly', status, started_at: ago(h), finished_at: status === 'running' ? null : ago(h - 0.01), heartbeat_at: ago(h), error_text: null, ...extra });

describe('evaluateHealth', () => {
  it('healthy: recent success, few errors', () => {
    const h = evaluateHealth([run('succeeded', 1), run('failed', 2)], 3, now);
    expect(h.ok).toBe(true);
    expect(h.notes.join(' ')).toMatch(/1 jam lalu/);
  });
  it('no success for more than 36 hours', () => {
    const h = evaluateHealth([run('succeeded', 40)], 0, now);
    expect(h.ok).toBe(false);
    expect(h.problems[0]).toMatch(/40 jam lalu/);
  });
  it('stuck run without heartbeat', () => {
    const h = evaluateHealth([run('running', 2, { heartbeat_at: ago(1) }), run('succeeded', 3)], 0, now);
    expect(h.problems.join(' ')).toMatch(/macet/);
    expect(evaluateHealth([run('running', 0.1), run('succeeded', 3)], 0, now).ok).toBe(true);
  });
  it('three failures in a row, with the last error', () => {
    const h = evaluateHealth([run('failed', 1, { error_text: 'Jubelio 500' }), run('failed', 2), run('failed', 3), run('succeeded', 4)], 0, now);
    expect(h.problems.join(' ')).toMatch(/3 sinkronisasi terakhir gagal.*Jubelio 500/);
  });
  it('many app errors', () => {
    expect(evaluateHealth([run('succeeded', 1)], 25, now).problems.join(' ')).toMatch(/25 error aplikasi/);
  });
  it('empty history', () => {
    expect(evaluateHealth([], 0, now).ok).toBe(false);
  });
});
