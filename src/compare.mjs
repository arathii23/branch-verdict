import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { runProcess } from './process.mjs';

const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX']) {
  delete gitEnv[key];
}

const knownOutcomes = new Set(['passed', 'failed']);
const maximumTimeout = 2_147_483_647;
const maximumAttempts = 20;

function rejectUnknownOptions(value, allowed, location) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`Unknown option ${location}.${key}.`);
  }
}

export async function git(cwd, args, signal, limit = 131_072) {
  const result = await runProcess('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, signal, timeoutMs: 120_000, env: gitEnv, limit,
  });
  if (result.status !== 'passed') {
    const details = result.stderr.trim() || result.error || result.status;
    throw new Error(`Git ${args[0]} failed: ${details}`);
  }
  return result;
}

function parseSteps(steps, section) {
  if (!Array.isArray(steps)) throw new Error(`"${section}" must be an array.`);
  const names = new Set();

  return steps.map((step, index) => {
    const location = `${section}[${index}]`;
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      throw new Error(`${location} must be an object.`);
    }
    rejectUnknownOptions(step, ['name', 'command', 'args', 'timeoutMs', 'attempts'], location);

    const { name, command, args = [], timeoutMs = 30_000 } = step;
    if (typeof name !== 'string' || !name.trim() || names.has(name.trim())) {
      throw new Error(`${location} needs a unique, nonempty name.`);
    }
    if (typeof command !== 'string' || !command.trim() || command.includes('\0')) {
      throw new Error(`${location} needs an executable in "command".`);
    }
    if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
      throw new Error(`${location}.args must be an array of strings.`);
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > maximumTimeout) {
      throw new Error(`${location}.timeoutMs must be a positive integer no larger than ${maximumTimeout}.`);
    }
    if (section === 'setup' && Object.hasOwn(step, 'attempts')) {
      throw new Error(`${location}.attempts is available for checks only.`);
    }
    const attempts = Object.hasOwn(step, 'attempts') ? step.attempts : 1;
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > maximumAttempts) {
      throw new Error(`${location}.attempts must be an integer between 1 and ${maximumAttempts}.`);
    }

    names.add(name.trim());
    return { name: name.trim(), command, args, timeoutMs, ...(section === 'checks' && { attempts }) };
  });
}

async function readConfig(file) {
  const path = resolve(file);
  let config;
  try {
    config = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read check configuration ${path}: ${error.message}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('The check configuration must be a JSON object.');
  }
  rejectUnknownOptions(config, ['title', 'description', 'setup', 'checks'], 'config');
  for (const key of ['title', 'description']) {
    if (Object.hasOwn(config, key) && typeof config[key] !== 'string') {
      throw new Error(`config.${key} must be a string.`);
    }
  }

  const checks = parseSteps(config.checks, 'checks');
  if (checks.length === 0) throw new Error('Configure at least one check.');
  return {
    title: typeof config.title === 'string' ? config.title.trim() : '',
    description: typeof config.description === 'string' ? config.description.trim() : '',
    directory: dirname(path),
    setup: parseSteps(config.setup ?? [], 'setup'), checks,
  };
}

export function classify(baseline, candidate) {
  if (!knownOutcomes.has(baseline) || !knownOutcomes.has(candidate)) return 'inconclusive';
  if (baseline === 'passed') return candidate === 'passed' ? 'still-passing' : 'regressed';
  return candidate === 'passed' ? 'fixed' : 'still-failing';
}

export function parseChangedFiles(raw, truncated) {
  const records = raw.split('\0');
  const end = records.pop();
  if (end && !truncated) throw new Error('Git returned an incomplete changed-file record.');

  return records.map((record) => {
    const firstTab = record.indexOf('\t');
    const secondTab = record.indexOf('\t', firstTab + 1);
    if (firstTab === -1 || secondTab === -1) throw new Error('Git returned an invalid changed-file record.');
    const added = record.slice(0, firstTab);
    const removed = record.slice(firstTab + 1, secondTab);
    return {
      path: record.slice(secondTab + 1),
      added: added === '-' ? null : Number(added),
      removed: removed === '-' ? null : Number(removed),
    };
  });
}

async function readDiff(repo, base, candidate, signal) {
  const common = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
  const revisions = [base, candidate, '--'];
  const files = await git(repo, [...common, '--numstat', '-z', ...revisions], signal);
  const patch = await git(repo, [...common, '--unified=3', ...revisions], signal, 98_304);
  return {
    files: parseChangedFiles(files.stdout, files.stdoutTruncated),
    filesTruncated: files.stdoutTruncated,
    patch: patch.stdout,
    patchTruncated: patch.stdoutTruncated,
  };
}

function summarizeAttempts(attempts) {
  const statuses = new Set(attempts.map(({ status }) => status));
  let status = attempts[0].status;
  if (statuses.has('error')) status = 'error';
  else if (statuses.has('timeout')) status = 'timeout';
  else if (statuses.size > 1) status = 'flaky';

  return {
    status, attempts,
    durationMs: attempts.reduce((total, result) => total + result.durationMs, 0),
  };
}

async function runRevision(workspace, revision, config, signal) {
  function runStep(step) {
    const expand = (arg) => arg.replaceAll('{configDir}', config.directory);
    return runProcess(expand(step.command), step.args.map(expand), {
      cwd: workspace, signal, timeoutMs: step.timeoutMs, env: gitEnv,
    });
  }

  const setup = [];
  let blockedBy;
  for (const step of config.setup) {
    const result = await runStep(step);
    setup.push(result);
    if (result.status !== 'passed') {
      blockedBy = step.name;
      break;
    }
  }

  const checks = [];
  for (const step of config.checks) {
    if (blockedBy) {
      checks.push({ status: 'skipped', error: `Setup did not pass: ${blockedBy}` });
      continue;
    }

    const attempts = [];
    for (let index = 0; index < step.attempts; index++) {
      attempts.push(await runStep(step));
    }
    checks.push(attempts.length === 1 ? attempts[0] : summarizeAttempts(attempts));
  }

  return { ...revision, setup, checks };
}

async function runRevisions(repo, scratch, revisions, config, jobs, signal, progress) {
  const workspaces = [];
  for (const [index, revision] of revisions.entries()) {
    const workspace = join(scratch, `revision-${index}`);
    await git(repo, ['worktree', 'add', '--quiet', '--detach', workspace, revision.commit], signal);
    workspaces.push(workspace);
  }

  const stop = new AbortController();
  const workerSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const results = Array(revisions.length);
  let next = 0;

  async function worker() {
    try {
      while (next < revisions.length) {
        workerSignal.throwIfAborted();
        const index = next++;
        const revision = revisions[index];
        progress(`Running checks for ${revision.label} (${revision.commit.slice(0, 8)})`);
        results[index] = await runRevision(workspaces[index], revision, config, workerSignal);
      }
    } catch (error) {
      stop.abort(error);
      throw error;
    }
  }

  const workers = Array.from({ length: Math.min(jobs, revisions.length) }, worker);
  const settled = await Promise.allSettled(workers);
  const failure = settled.find(({ status }) => status === 'rejected');
  if (failure) throw failure.reason;
  return results;
}

async function resolveRevision(source, label, ref, signal) {
  const resolved = await git(source, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], signal);
  return { label, ref, commit: resolved.stdout.trim() };
}

export async function compare({ repo, base, candidates, checks, jobs = 1, signal, progress = () => {} }) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) {
    throw new Error('Jobs must be an integer from 1 to 8.');
  }
  const config = await readConfig(checks);
  const source = (await git(resolve(repo), ['rev-parse', '--show-toplevel'], signal)).stdout.replace(/\r?\n$/, '');
  const baselineRevision = await resolveRevision(source, 'Baseline', base, signal);
  const revisions = [];
  for (const candidate of candidates) {
    revisions.push(await resolveRevision(source, candidate.label, candidate.ref, signal));
  }

  const scratch = await mkdtemp(join(tmpdir(), 'branch-verdict-'));
  try {
    const sandboxRepo = join(scratch, 'repository');
    await git(scratch, ['clone', '--quiet', '--no-checkout', '--no-hardlinks', '--', source, sandboxRepo], signal);
    const [baseline, ...results] = await runRevisions(
      sandboxRepo, scratch, [baselineRevision, ...revisions], config, jobs, signal, progress,
    );
    for (const candidate of results) {
      candidate.diff = await readDiff(sandboxRepo, baseline.commit, candidate.commit, signal);
      candidate.outcomes = candidate.checks.map((result, index) => (
        classify(baseline.checks[index].status, result.status)
      ));
    }

    return {
      schemaVersion: 2,
      title: config.title || basename(source),
      description: config.description,
      createdAt: new Date().toISOString(),
      checks: config.checks,
      setup: config.setup,
      baseline,
      candidates: results,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
