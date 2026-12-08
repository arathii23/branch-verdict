import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { compare, git } = await import(pathToFileURL(resolve('src/compare.mjs')).href);
const scratch = await mkdtemp(join(tmpdir(), 'branch-verdict-self-review-'));
const repo = join(scratch, 'fixture');

try {
  await mkdir(repo);
  await git(repo, ['init', '--quiet', '--initial-branch=main']);
  await git(repo, [
    '-c', 'user.name=Branch Verdict Self Review', '-c', 'user.email=demo@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Initialize check fixture',
  ]);

  const script = join(scratch, 'flaky-check.cjs');
  await writeFile(script, `
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const file = 'attempt-number.txt';
const attempt = existsSync(file) ? Number(readFileSync(file, 'utf8')) + 1 : 1;
writeFileSync(file, String(attempt));
console.log('Attempt', attempt);
process.exitCode = attempt === 2 ? 1 : 0;
`);

  const config = join(scratch, 'checks.json');
  await writeFile(config, JSON.stringify({
    checks: [{ name: 'Intermittent check', command: process.execPath, args: [script], attempts: 3 }],
  }));

  const result = await compare({
    repo, base: 'main', candidates: [{ label: 'Same commit', ref: 'main' }], checks: config,
  });
  const [candidate] = result.candidates;
  assert.equal(candidate.checks[0].status, 'flaky', 'A pass/fail/pass check should be marked flaky');
  assert.deepEqual(candidate.checks[0].attempts.map(({ status }) => status), ['passed', 'failed', 'passed']);
  assert.deepEqual(candidate.outcomes, ['inconclusive']);
  console.log('All three attempt results were retained. The mixed result was marked inconclusive.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
