import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { compare, git } from '../src/compare.mjs';
import { runProcess } from '../src/process.mjs';

test('a successful command reaps a background child holding output pipes open', { timeout: 10_000 }, async () => {
  const result = await runProcess(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', 'process.send("ready"); setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    child.once('message', () => process.exit(0));
  `], { timeoutMs: 3000 });
  assert.equal(result.status, 'passed');
  assert.equal(result.exitCode, 0);
});

test('cancelling parallel checks stops workers before removing their checkouts', { timeout: 15_000 }, async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'branch-verdict-cancel-'));
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    await rm(repo, { recursive: true, force: true });
  });
  await git(repo, ['init', '--quiet', '--initial-branch=main']);
  await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Initial']);
  const script = join(repo, 'wait.mjs');
  const records = join(repo, 'workers.jsonl');
  await writeFile(script, `
    import { appendFileSync } from 'node:fs';
    appendFileSync(process.argv[2], JSON.stringify({ pid: process.pid, cwd: process.cwd() }) + '\\n');
    setInterval(() => {}, 1000);
  `);
  const checks = join(repo, 'checks.json');
  await writeFile(checks, JSON.stringify({ checks: [{
    name: 'Wait for cancellation', command: process.execPath, args: [script, records], timeoutMs: 10_000,
  }] }));

  const comparison = compare({ repo, base: 'main', candidates: [{ label: 'Candidate', ref: 'main' }], checks, jobs: 2, signal: controller.signal });
  const rejected = assert.rejects(comparison, /Requested cancellation/);
  let workers = [];
  try {
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        workers = (await readFile(records, 'utf8')).trim().split('\n').map(JSON.parse);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (workers.length === 2) break;
      await setTimeout(20);
    }
  } finally {
    controller.abort(new Error('Requested cancellation'));
    await rejected;
  }

  assert.equal(workers.length, 2);
  for (const worker of workers) {
    assert.throws(() => process.kill(worker.pid, 0), { code: 'ESRCH' });
    await assert.rejects(readFile(join(worker.cwd, 'anything')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(dirname(worker.cwd), 'repository', '.git', 'HEAD')), { code: 'ENOENT' });
  }
});

test('misspelled config settings are rejected before running checks', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'branch-verdict-config-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const checks = join(directory, 'checks.json');
  const step = { name: 'Example', command: process.execPath };
  for (const [config, message] of [
    [{ checks: [{ ...step, attempt: 3 }] }, /Unknown option checks\[0\]\.attempt/],
    [{ checks: [{ ...step, timeout: 100 }] }, /Unknown option checks\[0\]\.timeout/],
    [{ checks: [step], setUp: [] }, /Unknown option config\.setUp/],
    [{ checks: [step], title: 42 }, /config.title must be a string/],
  ]) {
    await writeFile(checks, JSON.stringify(config));
    await assert.rejects(compare({ repo: directory, checks, candidates: [], base: 'HEAD' }), message);
  }
});
