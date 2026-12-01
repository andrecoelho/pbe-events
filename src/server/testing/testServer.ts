// Starts the real server (src/server/index.ts) in its own process on a free port, against POSTGRES_URL, for the
// live-run tests. `await using server = await startTestServer()` stops it at the end of the scope; or call stop().
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type TestServer = {
  url: string;
  // Everything the server printed, for a failing test's message.
  output: () => string;
  stop: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
};

const ROOT = join(import.meta.dir, '../../..');

export async function startTestServer({ production = false } = {}): Promise<TestServer> {
  const dataDir = await mkdtemp(join(tmpdir(), 'pbe-test-'));
  const proc = Bun.spawn(['bun', 'src/server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: '0',
      PBE_APP_DATA_PATH: dataDir,
      NODE_ENV: production ? 'production' : 'test',
      NO_COLOR: '1'
    },
    stdout: 'pipe',
    stderr: 'pipe'
  });

  let output = '';
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();

    for await (const chunk of stream) output += decoder.decode(chunk, { stream: true });
  };

  void collect(proc.stdout);
  void collect(proc.stderr);

  // The server prints "Server running at http://localhost:<port>/" once it listens.
  const deadline = Date.now() + 15_000;
  let url: string | undefined;

  while (!url) {
    url = output.match(/Server running at \D*(http:\/\/localhost:\d+)/)?.[1];

    if (proc.exitCode !== null || Date.now() > deadline) {
      proc.kill();
      throw new Error(`The test server didn't start:\n${output}`);
    }

    if (!url) await Bun.sleep(20);
  }

  const stop = async () => {
    proc.kill();
    await proc.exited;
  };

  return { url, output: () => output, stop, [Symbol.asyncDispose]: stop };
}
