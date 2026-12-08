const outcomeLabels = {
  fixed: 'Fixed',
  regressed: 'Regressed',
  'still-passing': 'Still passing',
  'still-failing': 'Still failing',
  inconclusive: 'Inconclusive',
};

const executionLabels = {
  passed: 'Passed', failed: 'Failed', flaky: 'Flaky',
  timeout: 'Timed out', error: 'Could not run', skipped: 'Skipped',
};

export function assessGate(candidates, label) {
  const { outcomes } = candidates.find((candidate) => candidate.label === label);
  const regressions = outcomes.filter((outcome) => outcome === 'regressed').length;
  const inconclusive = outcomes.filter((outcome) => outcome === 'inconclusive').length;
  return { label, regressions, inconclusive, exitCode: regressions ? 2 : inconclusive ? 3 : 0 };
}

function markdown(value) {
  return value.replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
    .replace(/[\\`*_{}\[\]()#+.!|]/g, '\\$&')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('@', '&#64;').replaceAll(':', '&#58;');
}

export function renderSummary(report) {
  const revisions = [report.baseline, ...report.candidates];
  const lines = [`# ${markdown(report.title)}`, ''];
  if (report.gate) {
    const { label, exitCode, regressions, inconclusive } = report.gate;
    lines.push(`**Gate ${exitCode === 0 ? 'passed' : 'blocked'}** · ${markdown(label)} · ${regressions} regressed · ${inconclusive} inconclusive`, '');
  }
  lines.push('## Revisions', '');
  for (const revision of revisions) {
    lines.push('- ' + markdown(revision.label) + ' `' + revision.commit + '`');
  }
  lines.push('', '## Checks', '',
    `| Check | ${revisions.map(({ label }) => markdown(label)).join(' | ')} |`,
    `| ${Array(revisions.length + 1).fill('---').join(' | ')} |`);
  for (const [index, check] of report.checks.entries()) {
    const baseline = executionLabels[report.baseline.checks[index].status];
    const results = report.candidates.map(({ outcomes }) => outcomeLabels[outcomes[index]]);
    lines.push(`| ${[markdown(check.name), baseline, ...results].join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
}

function xml(value) {
  const replacements = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
  return String(value)
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\uFFFD')
    .replace(/[&<>"']/g, (character) => replacements[character]);
}

function junitCase(report, candidate, index) {
  const outcome = candidate.outcomes[index];
  const candidateResult = candidate.checks[index];
  const time = ((candidateResult.durationMs ?? 0) / 1000).toFixed(3);
  const attributes = `classname="${xml(candidate.label)}" name="${xml(report.checks[index].name)}" time="${time}"`;
  let detail = '';
  if (outcome === 'regressed') {
    detail = '<failure type="regression" message="The check passed on the baseline and failed on this candidate."/>';
  } else if (outcome === 'inconclusive') {
    const baseline = executionLabels[report.baseline.checks[index].status];
    const current = executionLabels[candidateResult.status];
    detail = `<error type="inconclusive" message="${xml(`Baseline: ${baseline}. Candidate: ${current}.`)}"/>`;
  } else if (outcome === 'still-failing') {
    detail = '<skipped message="The check also failed on the baseline."/>';
  }
  return detail ? `    <testcase ${attributes}>${detail}</testcase>` : `    <testcase ${attributes}/>`;
}

export function renderJunit(report) {
  const candidates = report.gate
    ? report.candidates.filter(({ label }) => label === report.gate.label)
    : report.candidates;
  const counts = { tests: 0, failures: 0, errors: 0, skipped: 0 };
  const suites = [];
  for (const candidate of candidates) {
    const suite = {
      tests: report.checks.length,
      failures: candidate.outcomes.filter((outcome) => outcome === 'regressed').length,
      errors: candidate.outcomes.filter((outcome) => outcome === 'inconclusive').length,
      skipped: candidate.outcomes.filter((outcome) => outcome === 'still-failing').length,
    };
    for (const key of Object.keys(counts)) counts[key] += suite[key];
    suites.push({ candidate, suite });
  }

  const attributes = (values) => Object.entries(values).map(([name, value]) => `${name}="${value}"`).join(' ');
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuites ${attributes(counts)}>`];
  for (const { candidate, suite } of suites) {
    lines.push(`  <testsuite name="${xml(candidate.label)}" ${attributes(suite)}>`);
    for (const index of report.checks.keys()) lines.push(junitCase(report, candidate, index));
    lines.push('  </testsuite>');
  }
  lines.push('</testsuites>');
  return `${lines.join('\n')}\n`;
}
