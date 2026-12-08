import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, git } from './compare.mjs';

const fixture = fileURLToPath(new URL('../examples/webhook/', import.meta.url));

export async function demo({ signal, progress } = {}) {
  const repo = await mkdtemp(join(tmpdir(), 'branch-verdict-webhook-'));
  const runGit = (args) => git(repo, args, signal);

  async function commit(source, message) {
    await copyFile(join(fixture, source), join(repo, 'receiver.mjs'));
    await runGit(['add', 'receiver.mjs']);
    await runGit([
      '-c', 'user.name=Branch Verdict Demo',
      '-c', 'user.email=demo@example.invalid',
      '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '-m', message,
    ]);
  }

  try {
    await runGit(['init', '--quiet', '--initial-branch=baseline']);
    await commit('receiver.original.mjs', 'Add webhook receiver');
    await runGit(['switch', '--quiet', '-c', 'mark-first', 'baseline']);
    await commit('receiver.mark-first.mjs', 'Mark deliveries before dispatch');
    await runGit(['switch', '--quiet', '-c', 'track-in-flight', 'baseline']);
    await commit('receiver.track-in-flight.mjs', 'Track active deliveries until dispatch succeeds');

    return await compare({
      repo, base: 'baseline', checks: join(fixture, 'checks.json'), signal, progress,
      candidates: [
        { label: 'Mark before dispatch', ref: 'mark-first' },
        { label: 'Track in-flight deliveries', ref: 'track-in-flight' },
      ],
    });
  } finally {
    await rm(repo, { recursive: true, force: true, maxRetries: 3 });
  }
}
