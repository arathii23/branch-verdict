import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const source = fileURLToPath(new URL('../', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'branch-verdict-package-'));

try {
  const env = { ...process.env, npm_config_cache: join(scratch, 'npm-cache') };
  const packed = await run('npm', ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', scratch], {
    cwd: source, env, timeout: 60_000,
  });
  const [{ filename }] = JSON.parse(packed.stdout);
  const installation = join(scratch, 'install');
  await mkdir(installation);
  await run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save', join(scratch, filename)], {
    cwd: installation, env, timeout: 60_000,
  });

  const executable = join(installation, 'node_modules', '.bin', 'branch-verdict');
  const help = await run(executable, ['--help'], { cwd: installation, env, timeout: 10_000 });
  assert.match(help.stdout, /Branch Verdict/);
  const report = join(installation, 'demo.html');
  await run(executable, ['demo', '--output', report], { cwd: installation, env, timeout: 60_000 });
  const html = await readFile(report, 'utf8');
  const payload = html.match(/<script id="report-data" type="application\/json">(.*?)<\/script>/s);
  assert.ok(payload, 'The installed CLI should embed its generated report data');
  const data = JSON.parse(payload[1]);
  assert.equal(data.title, 'Webhook delivery retry');
  assert.deepEqual(data.candidates[0].outcomes, ['still-passing', 'still-passing', 'fixed', 'regressed', 'still-passing']);
  console.log(`Verified ${filename} installs offline and the installed CLI generates the webhook report.`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
