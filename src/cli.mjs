import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { compare } from './compare.mjs';
import { demo } from './demo.mjs';
import { writeReport } from './report.mjs';

const usage = `Branch Verdict

  npm run demo -- --output out/demo.html
  npm run compare -- --repo /path/to/repo --base main \\
    --candidate "Candidate A=branch-a" --candidate "Candidate B=branch-b" \\
    --checks checks.json --output out/report.html [--gate "Candidate A"]

Compare committed Git revisions using the same check commands.
Open the generated HTML file to review the evidence.
The optional gate returns 2 for regressions or 3 for inconclusive comparisons.`;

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

function reportGate(candidates, label) {
  const { outcomes } = candidates.find((candidate) => candidate.label === label);
  const regressions = outcomes.filter((outcome) => outcome === 'regressed').length;
  const inconclusive = outcomes.filter((outcome) => outcome === 'inconclusive').length;
  const exitCode = regressions ? 2 : inconclusive ? 3 : 0;
  const verdict = exitCode === 0 ? 'passed' : 'blocked';
  console.log(`Gate ${verdict} for ${label}: ${regressions} regressed, ${inconclusive} inconclusive.`);
  return exitCode;
}

async function main([action, ...args], signal) {
  if (!action || action === '--help' || action === 'help') {
    console.log(usage);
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
    });
  }

  const { values } = parseArgs({ args, options });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!/\.html$/i.test(values.output)) throw new Error('The report output must end in .html.');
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
    result = await compare({ ...runtime, ...values, candidates });
  }

  signal.throwIfAborted();
  const path = await writeReport(result, values.output);
  console.log(`Report ready at ${pathToFileURL(path).href}`);
  signal.throwIfAborted();
  if (values.gate !== undefined) process.exitCode = reportGate(result.candidates, values.gate);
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
