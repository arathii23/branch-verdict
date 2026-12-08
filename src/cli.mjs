import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { assessGate, renderJunit, renderSummary } from './ci-report.mjs';
import { compare } from './compare.mjs';
import { demo } from './demo.mjs';
import { writeArtifact, writeReport } from './report.mjs';

const usage = `Branch Verdict

  npm run demo -- --output out/demo.html
  npm run compare -- --repo /path/to/repo --base main \\
    --candidate "Candidate A=branch-a" --candidate "Candidate B=branch-b" \\
    --checks checks.json --output out/report.html [--gate "Candidate A"]

Compare committed Git revisions using the same check commands.
Open the generated HTML file to review the evidence.

  --jobs N             Run up to N revision pipelines at once (1–8, default 1).
  --summary PATH.md    Write commits and outcomes in Markdown for code review.
  --junit PATH.xml     Write JUnit XML for CI test reporting.
  --gate LABEL         Return 2 for regressions or 3 for inconclusive comparisons.
  --version            Print the installed version.`;

function parseCandidates(values) {
  const labels = new Set(['Baseline']);
  return values.map((value) => {
    const equals = value.indexOf('=');
    const label = value.slice(0, equals).trim();
    const ref = value.slice(equals + 1).trim();
    if (equals < 1 || !label || !ref) throw new Error('Use --candidate "Label=git-ref".');
    if (labels.has(label)) throw new Error(`Each candidate needs a distinct label: ${label}`);
    labels.add(label);
    return { label, ref };
  });
}

async function canonicalPath(path) {
  try {
    return await realpath(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return join(await canonicalPath(dirname(path)), basename(path));
  }
}

async function validateDestinations(values) {
  const used = new Map();
  if (values.checks) used.set(await canonicalPath(resolve(values.checks)), '--checks');
  for (const [option, extension] of [['output', '.html'], ['summary', '.md'], ['junit', '.xml']]) {
    const path = values[option];
    if (path === undefined) continue;
    if (!path.toLowerCase().endsWith(extension)) {
      throw new Error(`--${option} must end in ${extension}.`);
    }
    const canonical = await canonicalPath(resolve(path));
    if (used.has(canonical)) throw new Error(`--${option} and ${used.get(canonical)} must use different files.`);
    used.set(canonical, `--${option}`);
  }
}

async function main([action, ...args], signal) {
  if (!action || action === '--help' || action === 'help') {
    console.log(usage);
    return;
  }
  if (action === '--version') {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(version);
    return;
  }
  if (!['compare', 'demo'].includes(action)) throw new Error(`Unknown command: ${action}`);

  const options = {
    help: { type: 'boolean', short: 'h' },
    output: { type: 'string', default: 'branch-verdict.html' },
  };
  if (action === 'compare') {
    Object.assign(options, {
      repo: { type: 'string', default: '.' },
      base: { type: 'string' },
      candidate: { type: 'string', multiple: true, default: [] },
      checks: { type: 'string' },
      gate: { type: 'string' },
      jobs: { type: 'string', default: '1' },
      summary: { type: 'string' },
      junit: { type: 'string' },
    });
  }

  const { values } = parseArgs({ args, options });
  if (values.help) {
    console.log(usage);
    return;
  }
  await validateDestinations(values);
  const progress = (message) => console.log(message);
  const runtime = { signal, progress };

  let result;
  if (action === 'demo') {
    result = await demo(runtime);
  } else {
    if (!values.base || !values.checks || values.candidate.length === 0) {
      throw new Error('Compare requires --base, --checks, and at least one --candidate.');
    }
    const candidates = parseCandidates(values.candidate);
    if (values.gate !== undefined && !candidates.some(({ label }) => label === values.gate)) {
      throw new Error(`--gate must match a candidate label: ${JSON.stringify(values.gate)}`);
    }
    if (!/^[1-8]$/.test(values.jobs)) throw new Error('--jobs must be an integer from 1 to 8.');
    result = await compare({ ...runtime, ...values, candidates, jobs: Number(values.jobs) });
    if (values.gate !== undefined) result.gate = assessGate(result.candidates, values.gate);
  }

  signal.throwIfAborted();
  const path = await writeReport(result, values.output);
  console.log(`Report ready at ${pathToFileURL(path).href}`);
  if (values.summary) await writeArtifact(values.summary, renderSummary(result));
  if (values.junit) await writeArtifact(values.junit, renderJunit(result));
  signal.throwIfAborted();
  if (result.gate) {
    const { label, regressions, inconclusive, exitCode } = result.gate;
    const verdict = exitCode === 0 ? 'passed' : 'blocked';
    console.log(`Gate ${verdict} for ${label}: ${regressions} regressed, ${inconclusive} inconclusive.`);
    process.exitCode = exitCode;
  }
}

const controller = new AbortController();
for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(name, () => {
    process.exitCode = code;
    controller.abort(new Error(`Interrupted by ${name}.`));
  });
}

try {
  await main(process.argv.slice(2), controller.signal);
} catch (error) {
  console.error(`Branch Verdict: ${error.message}`);
  if (!process.exitCode) process.exitCode = 1;
}
