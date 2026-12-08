import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const reportAsset = (filename) => new URL(`./report/${filename}`, import.meta.url);

export async function renderReport(result) {
  const [template, css, js] = await Promise.all(
    ['index.html', 'styles.css', 'report.js'].map((file) => readFile(reportAsset(file), 'utf8')),
  );
  const data = JSON.stringify(result).replaceAll('<', '\\u003c');
  const content = { STYLES: css, SCRIPT: js, DATA: data };
  return template.replace(/<!-- (STYLES|SCRIPT|DATA) -->/g, (_, key) => content[key]);
}

export async function writeReport(result, destination) {
  const target = resolve(destination);
  const html = await renderReport(result);
  const directory = dirname(target);
  await mkdir(directory, { recursive: true });
  const staging = await mkdtemp(join(directory, '.branch-verdict-'));
  try {
    const file = join(staging, 'report.html');
    await writeFile(file, html, { mode: 0o600 });
    await rename(file, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return target;
}
