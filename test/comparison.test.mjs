import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classify, compare, git, parseChangedFiles } from '../src/compare.mjs';
import { demo } from '../src/demo.mjs';
import { runProcess } from '../src/process.mjs';
import { renderReport } from '../src/report.mjs';

test('webhook demo detects the retry regression and the clean fix', async () => {
  const report = await demo();
  assert.deepEqual(report.baseline.checks.map(({ status }) => status), [
    'passed', 'passed', 'failed', 'passed', 'passed',
  ]);
  const [markFirst, trackInFlight] = report.candidates;
  assert.deepEqual(markFirst.outcomes, [
    'still-passing', 'still-passing', 'fixed', 'regressed', 'still-passing',
  ]);
  assert.deepEqual(trackInFlight.outcomes, [
    'still-passing', 'still-passing', 'fixed', 'still-passing', 'still-passing',
  ]);
  assert.match(markFirst.checks[3].stderr, /dropped a retry/);
  assert.deepEqual(markFirst.diff.files.map(({ path }) => path), ['receiver.mjs']);
  assert.match(trackInFlight.diff.patch, /\+.*const inFlight = new Map/);
});

test('infrastructure failures are inconclusive even if another revision passes', () => {
  for (const status of ['timeout', 'error', 'skipped']) {
    assert.equal(classify('passed', status), 'inconclusive');
    assert.equal(classify(status, 'passed'), 'inconclusive');
  }
  assert.equal(classify('failed', 'failed'), 'still-failing');
});

test('timeouts and missing executables stay distinct from check failures', async () => {
  const results = await Promise.all([
    runProcess(process.execPath, ['-e', 'setInterval(() => {}, 100)'], { timeoutMs: 100 }),
    runProcess('branch-verdict-test-nonexistent-executable', []),
    runProcess(process.execPath, ['-e', 'process.exit(7)']),
  ]);
  assert.deepEqual(results.map(({ status }) => status), ['timeout', 'error', 'failed']);
  assert.equal(results[2].exitCode, 7);
});

test('capture preserves short output and caps oversized output', async () => {
  const result = await runProcess(process.execPath, ['-e', 'process.stdout.write("a".repeat(10000)); console.error("error")'], { limit: 100 });
  assert.equal(result.stdout.length, 100);
  assert.equal(result.stdoutTruncated, true);
  assert.equal(result.stderr.trim(), 'error');
  assert.equal(result.stderrTruncated, false);
});

test('changed-file parsing preserves tabs and ignores an incomplete truncated entry', () => {
  assert.deepEqual(parseChangedFiles('1\t2\tfile\twith tab.txt\0-\t-\timage.bin\0x', true), [
    { path: 'file\twith tab.txt', added: 1, removed: 2 },
    { path: 'image.bin', added: null, removed: null },
  ]);
});

test('setup failures skip checks in clean copies and leave the source uncommitted files intact', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'branch-verdict-test-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await git(repo, ['init', '--quiet', '--initial-branch=baseline']);
  await writeFile(join(repo, 'value.txt'), 'committed');
  await git(repo, ['add', 'value.txt']);
  await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Initial']);
  await writeFile(join(repo, 'value.txt'), 'uncommitted');

  const checks = join(repo, 'checks.json');
  await writeFile(checks, JSON.stringify({
    setup: [{
      name: 'Prepare', command: process.execPath,
      args: ['-e', 'const text = require("node:fs").readFileSync("value.txt", "utf8"); console.log(text); process.exit(1)'],
    }],
    checks: [{ name: 'Should be skipped', command: process.execPath, args: ['-e', 'process.exit(0)'] }],
  }));

  const report = await compare({
    repo, base: 'baseline', candidates: [{ label: 'Candidate', ref: 'baseline' }], checks,
  });
  assert.equal(await readFile(join(repo, 'value.txt'), 'utf8'), 'uncommitted');
  assert.equal(report.baseline.setup[0].stdout.trim(), 'committed');
  assert.equal(report.baseline.checks[0].status, 'skipped');
  assert.equal(report.candidates[0].outcomes[0], 'inconclusive');
});

test('report embeds command output as inert data', async () => {
  const output = '</script><script>alert("example")</script>';
  const html = await renderReport({ output });
  const data = html.match(/id="report-data" type="application\/json">(.*?)<\/script>/s)[1];
  assert.equal(data.includes('<'), false);
  assert.deepEqual(JSON.parse(data), { output });
});
