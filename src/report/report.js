'use strict';

const report = JSON.parse(document.querySelector('#report-data').textContent);
const revisions = [report.baseline, ...report.candidates];
const candidateSelect = document.querySelector('#decision-candidate');
const evidence = document.querySelector('#evidence');
const evidenceBody = document.querySelector('#evidence-body');
const evidenceContext = document.querySelector('#evidence-context');
const viewPicker = document.querySelector('#view-picker');
const checkFilter = document.querySelector('#check-filter');
const checkSearch = document.querySelector('#check-search');
const checkCount = document.querySelector('#check-count');
const checkMatrix = document.querySelector('#check-matrix');
const emptyChecks = document.querySelector('#empty-checks');

const outcomes = {
  passed: ['Passed', 'good'],
  failed: ['Failed', 'bad'],
  timeout: ['Timed out', 'warn'],
  flaky: ['Flaky', 'warn'],
  error: ['Could not run', 'warn'],
  skipped: ['Skipped', 'warn'],
  fixed: ['Fixed', 'good'],
  regressed: ['Regressed', 'bad'],
  'still-passing': ['Still passing', 'neutral'],
  'still-failing': ['Still failing', 'bad'],
  inconclusive: ['Inconclusive', 'warn'],
};

function element(tag, content = '', className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = content;
  return node;
}

function commitLabel(revision, className = '') {
  const commit = element('code', revision.commit.slice(0, 8), className);
  commit.title = `${revision.ref} · ${revision.commit}`;
  return commit;
}

function download(filename, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = element('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function commandText(step) {
  return [step.command, ...step.args].map((argument, index) => (
    index === 0 && !/\s/.test(argument) ? argument : JSON.stringify(argument)
  )).join(' ');
}

function renderReportHeading() {
  document.title = `${report.title} · Branch Verdict`;
  document.querySelector('#report-title').textContent = report.title;
  if (report.description) {
    const description = document.querySelector('#report-description');
    description.textContent = report.description;
    description.hidden = false;
  }

  const baseline = element('p', 'Baseline');
  baseline.append(commitLabel(report.baseline));
  const date = element('time', new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(report.createdAt)));
  date.dateTime = report.createdAt;
  const meta = document.querySelector('#report-meta');
  meta.append(baseline, date);
  if (report.gate) {
    const gate = element('p', '', 'gate-meta');
    const passed = report.gate.exitCode === 0;
    gate.append(element('strong', passed ? 'Gate passed' : 'Gate blocked', passed ? 'good' : 'bad'), ` · ${report.gate.label}`);
    meta.append(gate);
  }
}

let selectedRevision = 0;
let selectedCheck = 0;
let selectedView = 'check';
let selectedFilter = 'all';
const checkButtons = [];
const checkRows = [];
const reviewOutcomes = new Set(['regressed', 'inconclusive', 'still-failing']);

function showEvidence(revisionIndex, checkIndex, view, moveFocus = false) {
  selectedRevision = revisionIndex;
  selectedCheck = checkIndex;
  selectedView = view;
  renderEvidence();
  if (moveFocus) {
    evidence.scrollIntoView({ block: 'start' });
    viewPicker.querySelector(`[data-view="${view}"]`).focus({ preventScroll: true });
  }
}

function renderCards() {
  const grid = document.querySelector('#candidate-grid');
  for (const [index, candidate] of report.candidates.entries()) {
    const card = element('article', '', 'candidate-card');
    const top = element('div', '', 'candidate-top');
    top.append(element('h3', candidate.label), commitLabel(candidate));

    const bottom = element('div', '', 'candidate-bottom');
    const stats = element('div', '', 'candidate-stats');
    for (const [status, label, color] of [
      ['fixed', 'fixed', 'good'], ['regressed', 'regressed', 'bad'],
      ['still-failing', 'still failing', 'bad'], ['inconclusive', 'inconclusive', 'warn'],
    ]) {
      const count = candidate.outcomes.filter((outcome) => outcome === status).length;
      if (count === 0 && (status === 'inconclusive' || status === 'still-failing')) continue;
      const stat = element('span', '', 'stat');
      stat.append(element('strong', count, count ? color : 'neutral'), ` ${label}`);
      stats.append(stat);
    }

    const patchLink = element('button', 'View patch ↗', 'link-button');
    patchLink.type = 'button';
    patchLink.setAttribute('aria-label', `View patch for ${candidate.label}`);
    patchLink.addEventListener('click', () => showEvidence(index + 1, selectedCheck, 'patch', true));
    bottom.append(stats, patchLink);
    card.append(top, bottom);
    grid.append(card);
  }
}

function renderMatrix() {
  const header = checkMatrix.createTHead().insertRow();
  const checkHeader = element('th', 'Check');
  checkHeader.scope = 'col';
  header.append(checkHeader);
  for (const revision of revisions) {
    const cell = element('th', revision.label);
    cell.scope = 'col';
    cell.append(commitLabel(revision, 'commit'));
    header.append(cell);
  }

  const body = checkMatrix.createTBody();
  for (const [checkIndex, check] of report.checks.entries()) {
    const row = body.insertRow();
    checkRows.push({
      row,
      name: check.name.toLowerCase(),
      needsReview: report.candidates.some(({ outcomes }) => reviewOutcomes.has(outcomes[checkIndex])),
    });
    const title = element('th', check.name);
    title.scope = 'row';
    row.append(title);

    checkButtons.push(revisions.map((revision, revisionIndex) => {
      const outcome = revision.outcomes?.[checkIndex] ?? revision.checks[checkIndex].status;
      const [label, color] = outcomes[outcome];
      const button = element('button', label, `outcome ${color}`);
      button.type = 'button';
      button.setAttribute('aria-label', `${check.name} · ${revision.label} · ${label}`);
      button.setAttribute('aria-controls', 'evidence-body');
      button.addEventListener('click', () => showEvidence(revisionIndex, checkIndex, 'check'));
      row.insertCell().append(button);
      return button;
    }));
  }
}

function filterChecks() {
  const query = checkSearch.value.trim().toLowerCase();
  const reviewOnly = selectedFilter === 'review';
  let visible = 0;
  for (const { row, name, needsReview } of checkRows) {
    const matches = name.includes(query) && (!reviewOnly || needsReview);
    row.hidden = !matches;
    if (matches) visible++;
  }

  for (const button of checkFilter.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === selectedFilter));
  }
  checkMatrix.parentElement.hidden = visible === 0;
  emptyChecks.hidden = visible > 0;
  checkCount.textContent = query || reviewOnly ? `Showing ${visible} of ${checkRows.length} checks` : '';
}

function addOutput(container, name, output, truncated) {
  if (!output && !truncated) return;
  const label = truncated ? `${name} · truncated` : name;
  const content = element('pre', output, 'output');
  content.tabIndex = 0;
  content.setAttribute('aria-label', label);
  container.append(element('p', label, 'log-label'), content);
}

function addRunDetails(container, step, result) {
  const details = [];
  if (result.durationMs !== undefined) details.push(`${result.durationMs} ms`);
  if (result.exitCode != null && result.exitCode >= 0) details.push(`Exit ${result.exitCode}`);
  if (result.exitSignal) details.push(result.exitSignal);
  if (result.status === 'timeout') details.push(`Limit ${step.timeoutMs} ms`);
  if (details.length) container.append(element('p', details.join(' · '), 'result-meta'));
  if (result.error) container.append(element('p', result.error, 'blocker'));
  addOutput(container, 'stdout', result.stdout, result.stdoutTruncated);
  addOutput(container, 'stderr', result.stderr, result.stderrTruncated);
}

function addResult(container, step, result, showName = true) {
  const [label, color] = outcomes[result.status];
  const title = element('div', '', 'result-title');
  if (showName) title.append(element('h3', step.name));
  title.append(element('span', label, color));
  container.append(title, element('code', commandText(step), 'command'));

  if (!result.attempts) {
    addRunDetails(container, step, result);
    return;
  }

  const { attempts } = result;
  container.append(element('p', `${attempts.length} attempts · ${result.durationMs} ms total`, 'result-meta'));
  const firstUnsuccessful = attempts.findIndex(({ status }) => status !== 'passed');
  for (const [index, attempt] of attempts.entries()) {
    const [attemptLabel, attemptColor] = outcomes[attempt.status];
    const detail = element('details', '', 'attempt');
    const heading = element('summary', `Attempt ${index + 1}`);
    heading.append(element('span', attemptLabel, attemptColor));
    detail.append(heading);
    detail.open = index === Math.max(0, firstUnsuccessful);
    const contents = element('div', '', 'attempt-details');
    addRunDetails(contents, step, attempt);
    detail.append(contents);
    container.append(detail);
  }
}

function renderCheck(revision, container = evidenceBody, showName = true) {
  const result = revision.checks[selectedCheck];
  addResult(container, report.checks[selectedCheck], result, showName);
  if (result.status === 'skipped') {
    const setupIndex = revision.setup.length - 1;
    const detail = element('details');
    detail.append(element('summary', 'Show setup failure', 'command'));
    addResult(detail, report.setup[setupIndex], revision.setup[setupIndex]);
    container.append(detail);
  } else if (!result.attempts && !result.stdout && !result.stderr) {
    container.append(element('p', 'The command produced no output.', 'evidence-note'));
  }
}

function renderComparison(revision) {
  evidenceContext.textContent = report.checks[selectedCheck].name;
  const comparison = element('div', '', 'comparison');
  for (const current of [report.baseline, revision]) {
    const panel = element('article', '', 'comparison-revision');
    const heading = element('div', '', 'comparison-heading');
    heading.append(element('h3', current.label), commitLabel(current, 'commit'));
    panel.append(heading);
    renderCheck(current, panel, false);
    comparison.append(panel);
  }
  evidenceBody.append(comparison);
}

function renderFiles(diff) {
  if (diff.files.length === 0 && !diff.filesTruncated) {
    evidenceBody.append(element('p', 'No files differ from the baseline.', 'evidence-note'));
    return;
  }
  const table = element('table', '', 'detail-table');
  const head = table.createTHead().insertRow();
  for (const label of ['File', 'Added', 'Removed']) {
    const cell = element('th', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const file of diff.files) {
    const row = body.insertRow();
    row.insertCell().append(element('code', file.path));
    row.insertCell().append(element('span', file.added ?? 'Binary', 'good'));
    row.insertCell().append(element('span', file.removed ?? 'Binary', 'bad'));
  }
  evidenceBody.append(table);
  if (diff.filesTruncated) evidenceBody.append(element('p', 'The file list reached the capture limit.', 'evidence-note'));
}

function renderPatch(diff) {
  if (!diff.patch) {
    evidenceBody.append(element('p', 'No patch to display.', 'evidence-note'));
    return;
  }
  const patch = element('pre', '', 'output patch');
  patch.tabIndex = 0;
  patch.setAttribute('role', 'region');
  patch.setAttribute('aria-label', 'Git patch');
  const lines = diff.patch.replace(/\n$/, '').split('\n');
  for (const line of lines) {
    let color = '';
    if (/^(diff |index |--- |\+\+\+ |@@)/.test(line)) color = 'hunk';
    else if (line.startsWith('+')) color = 'added';
    else if (line.startsWith('-')) color = 'removed';
    const entry = element('span', `${line}\n`, color);
    patch.append(entry);
  }
  evidenceBody.append(patch);
  if (diff.patchTruncated) evidenceBody.append(element('p', 'The patch reached the capture limit.', 'evidence-note'));
}

function renderEvidence() {
  const revision = revisions[selectedRevision];
  evidenceContext.replaceChildren(`${revision.label} · `, commitLabel(revision, 'commit'));
  evidenceBody.replaceChildren();
  viewPicker.hidden = selectedRevision === 0;

  for (const button of viewPicker.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === selectedView));
  }
  for (const [index, check] of checkButtons.entries()) {
    for (const [revisionIndex, button] of check.entries()) {
      const showsCheck = selectedView === 'check' || selectedView === 'compare';
      const pressed = showsCheck && index === selectedCheck && revisionIndex === selectedRevision;
      button.setAttribute('aria-pressed', String(pressed));
    }
  }

  if (selectedView === 'files') renderFiles(revision.diff);
  else if (selectedView === 'patch') renderPatch(revision.diff);
  else if (selectedView === 'compare') renderComparison(revision);
  else renderCheck(revision);
}

function markdownText(value) {
  return value.replace(/\s+/g, ' ').trim().replace(/[\\`*_{}\[\]<>()#+.!|]/g, '\\$&');
}

function renderDecision() {
  const placeholder = element('option', 'Choose a candidate');
  placeholder.value = '';
  placeholder.disabled = true;
  placeholder.selected = true;
  candidateSelect.append(placeholder);
  for (const [index, candidate] of report.candidates.entries()) {
    const option = element('option', candidate.label);
    option.value = index;
    candidateSelect.append(option);
  }
  const defer = element('option', 'Defer decision');
  defer.value = 'defer';
  candidateSelect.append(defer);

  document.querySelector('#decision-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const candidate = report.candidates[candidateSelect.value];
    const decision = candidate ? `Selected **${markdownText(candidate.label)}**` : 'Decision deferred';
    const notes = document.querySelector('#decision-notes').value.trim();
    const rows = report.checks.map((check, index) => {
      const labels = revisions.map((revision) => {
        const result = revision.checks[index];
        const [label] = outcomes[revision.outcomes?.[index] ?? result.status];
        if (!result.attempts) return label;
        const passed = result.attempts.filter(({ status }) => status === 'passed').length;
        return `${label} (${passed}/${result.attempts.length} passed)`;
      });
      return `| ${[markdownText(check.name), ...labels].join(' | ')} |`;
    });
    const markdown = [
      `# ${markdownText(report.title)}`, '', decision, '', `Evidence generated ${report.createdAt}.`, '',
      ...(notes ? ['## Reasoning', '', notes, ''] : []),
      '## Revisions', '',
      ...revisions.map((revision) => `- ${markdownText(revision.label)} \`${revision.commit}\``), '',
      '## Checks', '',
      `| Check | ${revisions.map((revision) => markdownText(revision.label)).join(' | ')} |`,
      `| ${Array(revisions.length + 1).fill('---').join(' | ')} |`,
      ...rows, '',
    ].join('\n');
    download('branch-verdict-decision.md', 'text/markdown;charset=utf-8', markdown);
  });
}

document.querySelector('#export-json').addEventListener('click', () => {
  download('branch-verdict-evidence.json', 'application/json', `${JSON.stringify(report, null, 2)}\n`);
});
for (const button of viewPicker.querySelectorAll('button')) {
  button.addEventListener('click', () => showEvidence(selectedRevision, selectedCheck, button.dataset.view));
}
for (const button of checkFilter.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    selectedFilter = button.dataset.filter;
    filterChecks();
  });
}
checkSearch.addEventListener('input', filterChecks);

renderReportHeading();
renderCards();
renderMatrix();
renderDecision();

const highlight = ['regressed', 'inconclusive'].find((outcome) => (
  report.candidates.some((candidate) => candidate.outcomes.includes(outcome))
));
if (highlight) {
  const candidate = report.candidates.findIndex(({ outcomes }) => outcomes.includes(highlight));
  showEvidence(candidate + 1, report.candidates[candidate].outcomes.indexOf(highlight), 'check');
} else {
  showEvidence(0, 0, 'check');
}
