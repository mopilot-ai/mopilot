// The app leaves through app.exit (the quit deadline does, and `will-quit` never runs): the ssh tunnel of a machine does not outlive it (#6362).
// e2e-covers: electron/host/started.cjs electron/host/sshTunnel.cjs electron/platform/endsWithProcess.cjs
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { test, expect } from './fixtures/app';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { watchedApp } from './fixtures/appWatch';
import { endProcesses, tunnelProcesses, until } from './fixtures/tunnelProcs';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-quit-e2e-')));
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const harnesses = [{ id: 'claude', detected: true, signedIn: true }];

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_FLAGS: 'host.codePair=0',
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:me@box',
            name: 'me@box',
            address: 'me@box',
            socketPath: '/h/host.sock',
            capabilities: { shell: true },
            harnesses,
            // read when the registry file is written, not when the worker loads this file (#3548)
            get lastHeartbeat() {
              return Date.now();
            },
            setup: '',
          },
        ],
      },
    },
  },
});

test('with a machine’s tunnel up, leaving through app.exit leaves no ssh behind', async ({ harness }) => {
  expect(await until(() => tunnelProcesses(harness.dir).length > 0, 45_000), 'the machine’s tunnel started').toBe(true);
  const app = harness.app;
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  expect(await until(() => !!watchedApp(app)?.ended(), 30_000), 'the app’s process ended').toBe(true);
  const left = (await until(() => tunnelProcesses(harness.dir).length === 0, 5000)) ? [] : tunnelProcesses(harness.dir);
  endProcesses(left);
  expect(left.map((p) => p.args)).toEqual([]);
});
