// e2e-runner: bench
// MoMo's REAL home and a Host that is too old to hold it (#5627, #5626): a signed-in, invited account (seeded sign-in, a fake /api/me with the momo feature) and a real Host process over this
// runner's own sshd whose build says an older release. The first-run picker shows that machine as out of date and does not let it be picked; the update fix reaches the machine (it says
// what happened, never "already up to date"); once the Host runs the app's build (the files an update would leave, and a restart) the row is online and the home starts there.
// Named on the command line only: `node scripts/ci-cuj.mjs --spec tests/e2e/momo-home-needs-update.spec.ts`.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { momoRow, momoSetupDone } from './fixtures/momo';
import { REMOTE_FOLDER, type RemoteHost, REMOTE_ID, connectRemote, machineName, sshToSelf, startRemoteHost } from './fixtures/remoteHost';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');
test.skip(!process.env.GITHUB_ACTIONS, 'a runner only: it turns on sshd and writes the ssh config');

const HOME = os.homedir();
/** Where the fake account service listens: the app reads MOPILOT_API once, at launch, so the port is fixed. */
const API_PORT = 38_472;
const ROOT = path.resolve(__dirname, '../..');
/** A release older than this app's (a dev app is the repository's package version) and than any that can hold a home (shared/host/momoHomeClient.mjs HOME_MIN_HOST_VERSION), with a build id that is not the app's. */
const OLD = { build: '0000000000000000', version: '0.0.1' };
let remote: RemoteHost;
let api: http.Server;

/** The files an archive leaves beside the Host, which the app reads to tell whether the Host is its own build. */
function hostBuild(o: { build: string; version: string }) {
  fs.writeFileSync(path.join(ROOT, 'host/BUILD_ID'), `${o.build}\n`);
  fs.writeFileSync(path.join(ROOT, 'host/APP_VERSION'), `${o.version}\n`);
}

test.setTimeout(10 * 60_000);
test.beforeAll(async () => {
  fs.mkdirSync(REMOTE_FOLDER, { recursive: true });
  sshToSelf();
  hostBuild(OLD);
  remote = await startRemoteHost({ agents: 'claude+codex' });
  api = http.createServer((req, res) => {
    const json = (body: unknown, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.url?.startsWith('/api/desktop/token'))
      return json({ access_token: 'a'.repeat(32), refresh_token: 'r'.repeat(32), expires_in: 3600 });
    if (req.url?.startsWith('/api/me'))
      return json({ user: { id: 'user-e2e', email: 'momo@example.test', features: ['momo'] }, balanceMicros: 0, shareUsageData: false });
    if (req.url?.startsWith('/v1/models')) return json({ data: [] });
    return json({}, req.method === 'PUT' ? 200 : 404);
  });
  await new Promise<void>((r) => api.listen(API_PORT, '127.0.0.1', r));
});
test.afterAll(() => {
  api?.closeAllConnections();
  api?.close();
  remote?.stop();
  fs.rmSync(path.join(ROOT, 'host/BUILD_ID'), { force: true });
  fs.rmSync(path.join(ROOT, 'host/APP_VERSION'), { force: true });
  fs.rmSync(REMOTE_FOLDER, { recursive: true, force: true });
});
test.use({
  harnesses: 'claude',
  env: { MOPILOT_HOST_DEV: '1', MOPILOT_MOMO_TEST_HOST_CALL: '1', HOME, MOPILOT_API: `http://127.0.0.1:${API_PORT}` },
  seed: {
    // no automatic Host update: the update here is the one the owner asks for
    uiState: { prefs: { ...momoSetupDone.uiState.prefs, autoUpdate: false } },
    files: (d) =>
      fs.writeFileSync(
        `${d.userData}/mopilot-auth.json`,
        JSON.stringify({
          v: 1,
          enc: 'plain',
          data: Buffer.from(
            JSON.stringify({
              refreshToken: 'r'.repeat(32),
              gatewayKey: 'k'.repeat(32),
              user: { id: 'user-e2e', features: ['momo'] },
              deviceId: 'dev-e2e',
            }),
          ).toString('base64'),
        }),
      ),
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:runner@localhost',
            name: 'localhost',
            address: 'runner@localhost',
            socketPath: '/tmp/mm-remote-host/data/host.sock',
            capabilities: { shell: true },
            harnesses: [],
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

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

test('a Host too old to hold MoMo: the picker says so and will not take it, the update reaches it, and once it runs the app’s build the home starts there', async ({
  page,
}) => {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await connectRemote(page, remote, 'claude');
  const name = await machineName(page);
  // the app reads the Host as older than its own build
  await expect
    .poll(
      () =>
        page.evaluate(
          (id) => window.native.host.machines().then((r: any) => r.machines.find((m: any) => m.id === id)?.hostStale ?? null),
          REMOTE_ID,
        ),
      {
        timeout: 60_000,
      },
    )
    .toBe(true);
  await momoRow(page).click();
  await expect(page.getByRole('heading', { name: 'Where should MoMo live?' })).toBeVisible({ timeout: 25_000 });
  const pick = page.getByRole('radio', { name: new RegExp(name) });
  await expect(pick).toContainText('MoPilot there is out of date');
  await expect(pick).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, `Continue with ${name}`)).toHaveCount(0);

  // the update fix goes to the machine: whatever it says, it is about this machine's update, never "already up to date"
  const { fixId } = require('../../shared/momoFixId.mjs');
  const update = await page.evaluate(
    (id) => (window as any).native.momoHome.intent({ kind: 'fix', id }),
    fixId('update-machine', REMOTE_ID),
  );
  expect(String(update.cause ?? '')).not.toContain('already up to date');
  expect(String(update.cause ?? '')).not.toContain('can’t do that');
  // the update it started has ended (done or failed) before the Host is swapped: one still under way would hold the app's quit
  const row = () =>
    page.evaluate((id) => window.native.host.machines().then((r: any) => r.machines.find((m: any) => m.id === id) ?? null), REMOTE_ID);
  await expect.poll(async () => (await row())?.update ?? 'none', { timeout: 300_000 }).not.toBe('running');
  console.log(
    'update',
    JSON.stringify({ cause: update.cause, ok: update.ok, row: (await row())?.update, error: (await row())?.updateError }),
  );

  // what an update leaves: the app's own build beside the Host, and the Host restarted into it
  const { appHostBuild, appHostVersion } = require('../../electron/host/bundle.cjs');
  hostBuild({ build: appHostBuild(ROOT), version: appHostVersion(ROOT) });
  await remote.restart();
  await expect(pick).toHaveAttribute('aria-disabled', 'false', { timeout: 120_000 });
  await pick.click();
  await button(page, `Continue with ${name}`).click();
  await expect(button(page, `Runs on ${name}`)).toBeVisible({ timeout: 60_000 });
});
