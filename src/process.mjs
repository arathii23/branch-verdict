import { spawn } from 'node:child_process';

const processGroups = process.platform !== 'win32';

export function runProcess(command, args, {
  cwd, signal, timeoutMs = 30_000, limit = 32_768, env = process.env,
} = {}) {
  signal?.throwIfAborted();

  return new Promise((resolve, reject) => {
    const started = performance.now();
    const output = {
      stdout: { chunks: [], size: 0, truncated: false },
      stderr: { chunks: [], size: 0, truncated: false },
    };
    const child = spawn(command, args, {
      cwd, env, detached: processGroups, stdio: ['ignore', 'pipe', 'pipe'],
    });

    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (chunk) => {
        const capture = output[stream];
        const remaining = limit - capture.size;
        if (remaining > 0) {
          const captured = chunk.subarray(0, remaining);
          capture.chunks.push(captured);
          capture.size += captured.length;
        }
        capture.truncated ||= chunk.length > remaining;
      });
    }

    let timedOut = false;
    let spawnError;

    function terminate() {
      if (child.pid === undefined) return;
      try {
        if (processGroups) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') spawnError ??= error.message;
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);
    signal?.addEventListener('abort', terminate, { once: true });

    // Reap background children as soon as the command exits, including children
    // that keep the command's output pipes open.
    if (processGroups) child.once('exit', terminate);
    child.on('error', (error) => { spawnError = error.message; });
    child.on('close', (exitCode, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', terminate);
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }

      let status = 'passed';
      if (timedOut) status = 'timeout';
      else if (spawnError || exitSignal) status = 'error';
      else if (exitCode !== 0) status = 'failed';

      resolve({
        status, exitCode, exitSignal, error: spawnError,
        durationMs: Math.round(performance.now() - started),
        stdout: Buffer.concat(output.stdout.chunks).toString('utf8'),
        stderr: Buffer.concat(output.stderr.chunks).toString('utf8'),
        stdoutTruncated: output.stdout.truncated,
        stderrTruncated: output.stderr.truncated,
      });
    });
  });
}
