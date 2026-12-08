import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare, git } from '../src/compare.mjs';

test('parallel checkouts overlap and retain revision order in the report', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'branch-verdict-parallel-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await git(repo, ['init', '--quiet', '--initial-branch=baseline']);
  async function commit(label) {
    await writeFile(join(repo, 'revision.txt'), label);
    await git(repo, ['add', 'revision.txt']);
    await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', label]);
  }
  await commit('baseline');
  await git(repo, ['switch', '-qc', 'candidate']);
  await commit('candidate');

  const script = join(repo, 'overlap.mjs');
  await writeFile(script, `
    import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { setTimeout } from 'node:timers/promises';
    const shared = process.argv[2];
    const label = readFileSync('revision.txt', 'utf8');
    const needs = label === 'candidate' ? 'baseline-ready' : 'candidate-done';
    if (label === 'baseline') writeFileSync(join(shared, 'baseline-ready'), '');
    while (!existsSync(join(shared, needs))) await setTimeout(20);
    appendFileSync(join(shared, 'finish-order'), label + '\\n');
    if (label === 'candidate') writeFileSync(join(shared, 'candidate-done'), '');
    console.log(label);
  `);
  const checks = join(repo, 'checks.json');
  await writeFile(checks, JSON.stringify({ checks: [{
    name: 'Check two checkouts overlap', command: process.execPath, args: [script, repo], timeoutMs: 5_000,
  }] }));

  const input = { repo, base: 'baseline', candidates: [{ label: 'Candidate', ref: 'candidate' }], checks };
  await assert.rejects(compare({ ...input, jobs: 9 }), /Jobs must be an integer from 1 to 8/);
  const report = await compare({ ...input, jobs: 2 });
  assert.equal(await readFile(join(repo, 'finish-order'), 'utf8'), 'candidate\nbaseline\n');
  assert.equal(report.baseline.checks[0].stdout.trim(), 'baseline');
  assert.equal(report.candidates[0].checks[0].stdout.trim(), 'candidate');
  assert.deepEqual(report.candidates[0].outcomes, ['still-passing']);
});
