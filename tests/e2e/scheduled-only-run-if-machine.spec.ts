// "Only run if" for a task on a machine, in the real app: Test runs the command there, in the task's folder, and saving allows a command written outside MoPilot. MoPilot then starts again and nobody opens anything of that machine, which has no chat yet: a time this Mac starts there is still checked on it first, skipped while the command says no and started, with its output in the prompt, once it says yes.
// The machine is the fake `ssh` (fixtures/fake-ssh); the command is run by the real Host's handler, in the folder.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonLineLog } from '../../scripts/fixture-json-log.mjs';
import { connectSocket } from '../support/connectSocket';
import { test, expect, type Dirs } from './fixtures/app';
import { FAKE_SSH, FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { withPath } from './fixtures/nodeCommand';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-box-')));
const FOLDER = path.join(ROOT, 'app');
fs.mkdirSync(path.join(FOLDER, '.git'), { recursive: true });
const READY = path.join(FOLDER, 'ready');
const LOG = path.join(ROOT, 'host-calls.log');
const RESIDENT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gb-')));
const SOCK = path.join(RESIDENT, 'h.sock');
const AGENTS = [{ id: 'kimi', detected: true, signedIn: true }];
const COMMAND = 'pwd; test -f ready';
const ID = 'checked-there';

let resident: ChildProcess | null = null;
test.beforeAll(async () => {
  resident = spawn(process.execPath, [path.join(FAKE_SSH, 'host-chats.cjs')], {
    env: { ...process.env, FAKE_HOST_CHATS_SOCK: SOCK, FAKE_HOST_LOG: LOG },
    stdio: 'ignore',
  });
  (await connectSocket(SOCK, 'the resident Host to accept a connection', { timeoutMs: 10_000 })).destroy();
});
test.afterAll(() => {
  resident?.kill();
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.rmSync(RESIDENT, { recursive: true, force: true });
});
test.setTimeout(180_000);

/** The task as a file somebody wrote by hand: due once a minute on the machine, its command signed by no one. */
const seedTask = (d: Dirs) => {
  const dir = path.join(d.home, '.mopilot', 'automations', ID);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'automation.toml'),
    [
      'version = 1',
      `id = "${ID}"`,
      'kind = "cron"',
      'name = "Checked there"',
      'prompt = "look at the box"',
      'status = "PAUSED"',
      'rrule = "FREQ=MINUTELY;INTERVAL=1"',
      'harness = "acp:kimi"',
      'host_id = "ssh:me@box"',
      `cwds = ["${FOLDER}"]`,
      `precheck = "${COMMAND}"`,
      'precheck_output = true',
      `updated_at = ${Date.now()}`,
      '',
    ].join('\n'),
  );
};
test.use({
  harnesses: 'codex',
  acp: { kimi: {} },
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_LOG: LOG,
    FAKE_HOST_CHATS_SOCK: SOCK,
    FAKE_HOST_SCHEDULE_GATE: '1',
    FAKE_HOST_HARNESSES: JSON.stringify(AGENTS),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    uiState: SYSTEM_THEME,
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:me@box',
            name: 'box',
            address: 'me@box',
            socketPath: '/h/host.sock',
            capabilities: { shell: true },
            harnesses: AGENTS,
            // read when the registry file is written, not when the worker loads this file (#3548)
            get lastHeartbeat() {
              return Date.now();
            },
            setup: '',
          },
        ],
      },
    },
    files: seedTask,
  },
});

const checks = () =>
  (readJsonLineLog(LOG) as { method: string; params: Record<string, any> }[]).filter((c) => c.method === 'host.scheduleGateCheck');

test('a command is tested and checked on the task’s machine, also right after a restart', async ({ harness }) => {
  let page = harness.page;
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-row', { hasText: 'Checked there' }).click();
  await page.getByRole('button', { name: 'Task actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: /Schedule a task|Edit task/ });
  await expect(dialog.getByRole('textbox', { name: 'Only run if' })).toHaveValue(COMMAND);
  // the field is on once the machine said it knows the check
  await expect(dialog.getByText('Changed outside MoPilot. It runs after you save.')).toBeVisible({ timeout: 60_000 });
  const testButton = dialog.getByRole('button', { name: 'Test', exact: true });
  const result = dialog.getByTestId('sched-gate-result');
  await testButton.click();
  await expect(result).toContainText('Exit 1: the run would be skipped', { timeout: 30_000 });
  await expect(result).toContainText(FOLDER);
  expect(checks()[0].params).toEqual({ command: COMMAND, cwd: FOLDER });
  await shootBoth(page, harness.app, 'only-run-if-machine-test');
  await dialog.getByRole('button', { name: /^Save/ }).last().click();
  await expect(page.getByText('Scheduled task saved')).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  // nothing but the check asks the machine from here on
  await harness.relaunch();
  page = harness.page;
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();

  const runs = () => page.evaluate((id) => (window as any).native.automation.runs(id), ID) as Promise<any[]>;
  /** Moves the scheduler's clock on until a run like this is in the history. */
  const until = (ok: (r: any) => boolean) =>
    expect
      .poll(
        async () => {
          const done = (await runs()).some(ok);
          if (!done) await harness.app.evaluate(() => (globalThis as any).__schedulerAdvance?.(61_000));
          return done;
        },
        { intervals: [3000], timeout: 60_000 },
      )
      .toBe(true);
  await until((r) => r.gate === true || r.status === 'failed');
  expect((await runs())[0]).toMatchObject({ status: 'skipped', gate: true });
  expect(checks().at(-1)!.params).toEqual({ command: COMMAND, cwd: FOLDER, task: ID });
  expect((await runs()).some((r) => r.status === 'started')).toBe(false);

  fs.writeFileSync(READY, '');
  await until((r) => r.status === 'started');
  const started = (await runs()).find((r) => r.status === 'started');
  await page.getByRole('complementary').locator(`[data-sidebar-chat="${started.chatId}"]`).first().click();
  // its message went to the machine with what the command printed there
  await expect(
    page
      .getByRole('main')
      .getByText(/fake-host: look at the box/)
      .first(),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('main').getByText(FOLDER).first()).toBeVisible();
});
