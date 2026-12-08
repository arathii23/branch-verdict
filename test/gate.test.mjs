import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { git } from '../src/compare.mjs';
import { runProcess } from '../src/process.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

test('merge gate checks the selected candidate and writes evidence before blocking', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'branch-verdict-gate-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await git(repo, ['init', '--quiet', '--initial-branch=baseline']);
  const file = join(repo, 'feature.txt');
  async function commit(contents, title) {
    await writeFile(file, contents);
    await git(repo, ['add', 'feature.txt']);
    await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', title]);
  }
  await commit('working', 'Baseline');
  await git(repo, ['switch', '-qc', 'proposal']);
  await commit('broken', 'Proposal');

  const config = join(repo, 'gate-checks.json');
  await writeFile(config, JSON.stringify({ checks: [{
    name: 'Preserve <behavior> | @review', command: process.execPath,
    args: ['-e', 'if (require("node:fs").readFileSync("feature.txt", "utf8") !== "working") process.exit(1)'],
  }] }));

  async function evaluate(label, filename) {
    const path = join(repo, filename);
    const summary = path.replace(/\.html$/, '.md');
    const junit = path.replace(/\.html$/, '.xml');
    const result = await runProcess(process.execPath, [
      cli, 'compare', '--repo', repo, '--base', 'baseline', '--candidate', 'Unchanged=baseline',
      '--candidate', 'Proposed=proposal', '--checks', config, '--output', path, '--gate', label,
      '--summary', summary, '--junit', junit, '--jobs', '2',
    ]);
    return { ...result, path, summary, junit };
  }

  const invalid = await evaluate('Unknown', 'invalid.html');
  assert.equal(invalid.exitCode, 1);
  assert.doesNotMatch(invalid.stdout, /Running checks/);
  await assert.rejects(readFile(invalid.path), { code: 'ENOENT' });
  await assert.rejects(readFile(invalid.summary), { code: 'ENOENT' });
  await assert.rejects(readFile(invalid.junit), { code: 'ENOENT' });

  const pass = await evaluate('Unchanged', 'pass.html');
  assert.equal(pass.exitCode, 0);
  assert.match(pass.stdout, /Gate passed for Unchanged/);
  const passXml = await readFile(pass.junit, 'utf8');
  assert.match(passXml, /<testsuites tests="1" failures="0" errors="0" skipped="0">/);
  assert.doesNotMatch(passXml, /Proposed/);

  const regression = await evaluate('Proposed', 'regression.html');
  assert.equal(regression.exitCode, 2);
  assert.match(regression.stdout, /Report ready[^\n]*\nGate blocked.*1 regressed/);
  const html = await readFile(regression.path, 'utf8');
  assert.match(html, /"outcomes":\["regressed"\]/);
  assert.match(html, /"gate":\{"label":"Proposed","regressions":1,"inconclusive":0,"exitCode":2\}/);
  const markdown = await readFile(regression.summary, 'utf8');
  assert.match(markdown, /\*\*Gate blocked\*\* · Proposed/);
  assert.ok(markdown.includes('Preserve &lt;behavior&gt; \\| &#64;review'));
  assert.ok(markdown.includes('| Passed | Still passing | Regressed |'));
  assert.doesNotMatch(markdown, /feature\.txt/);
  const regressionXml = await readFile(regression.junit, 'utf8');
  assert.match(regressionXml, /name="Preserve &lt;behavior&gt; \| @review"/);
  assert.match(regressionXml, /<failure type="regression"/);

  await writeFile(config, JSON.stringify({ checks: [{
    name: 'Missing executable', command: 'branch-verdict-test-nonexistent-executable',
  }] }));
  const inconclusive = await evaluate('Proposed', 'inconclusive.html');
  assert.equal(inconclusive.exitCode, 3);
  assert.match(inconclusive.stdout, /Report ready[^\n]*\nGate blocked.*1 inconclusive/);
  assert.match(await readFile(inconclusive.path, 'utf8'), /"outcomes":\["inconclusive"\]/);
  assert.match(await readFile(inconclusive.junit, 'utf8'), /<error type="inconclusive"/);
});
