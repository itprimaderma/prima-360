// Runs the full extractor on the private sample PDFs. Skipped when fixtures-private/ is absent (CI, fresh clones).
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const has = existsSync('fixtures-private/1.pdf');
describe.skipIf(!has)('golden set', () => {
  it('reads every field correctly with no silent errors', () => {
    const out = execFileSync('npx', ['tsx', 'scripts/research/eval-golden.ts'], { encoding: 'utf8', shell: true });
    expect(out).toMatch(/WRONG-SILENT 0/);
    // spec §10 stage 1: every number and check mark equals the PDF
    expect(out).toMatch(/correct (\d+) \(100\.0%\)/);
    expect(out).toMatch(/missing 0/);
  }, 600_000);
});
