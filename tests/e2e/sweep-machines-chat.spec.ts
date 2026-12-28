// Presses every button a chat or new chat on a machine shows when something is in the way (Use This Mac, Start Host, Check again, Install, Retry, Sign in, Update), the Switch host dialog's fix, and a machine chat's pictures and Files pane, against the fake `ssh` and resident fake Host. Calls main would send to a real machine are recorded or stood in (fixtures/ipcTap.ts).
// e2e-runner: nightly
// e2e-covers: src/components/composer/ComposerModeChips.tsx src/components/composer/HostAwayStrip.tsx src/components/composer/HostAgentNote.tsx src/components/composer/HostModelPicker.tsx src/components/composer/SwitchHostFix.tsx src/components/composer/NoModelsNote.tsx src/components/composer/UpdateNeededCard.tsx src/components/thread/ThreadNotices.tsx src/components/thread/view/MessageImages.tsx src/components/panels/files/RemoteFiles.tsx src/components/panels/MachineFolderNote.tsx
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { connectSocket } from '../support/connectSocket';
import { readJsonLineLog } from '../../scripts/fixture-json-log.mjs';
import { test, expect, type Harness } from './fixtures/app';
import { tapIpc } from './fixtures/ipcTap';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH, FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-chat-sweep-')));
const FOLDER = path.join(ROOT, 'app');
fs.mkdirSync(path.join(FOLDER, '.git'), { recursive: true });
fs.mkdirSync(path.join(FOLDER, 'src'));
fs.writeFileSync(path.join(FOLDER, 'src', 'index.ts'), 'export const where = "inside src";\n');
fs.writeFileSync(path.join(FOLDER, 'README.md'), '# remote readme\n');
const LOG = path.join(ROOT, 'host-calls.log');
const OFFLINE = path.join(ROOT, 'offline');
const STARTED = path.join(ROOT, 'started');
const RESIDENT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hcs-')));
const SOCK = path.join(RESIDENT, 'h.sock');

let resident: ChildProcess | null = null;
test.beforeAll(async () => {
  resident = spawn(process.execPath, [path.join(FAKE_SSH, 'host-chats.cjs')], {
    env: { ...process.env, FAKE_HOST_CHATS_SOCK: SOCK, FAKE_HOST_LOG: LOG, FAKE_HOST_PICTURE: '1' },
    stdio: 'ignore',
  });
  (await connectSocket(SOCK, 'the resident Host to accept a connection', { timeoutMs: 10_000 })).destroy();
});
test.afterAll(() => {
  resident?.kill();
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.rmSync(RESIDENT, { recursive: true, force: true });
});
test.beforeEach(() => {
  for (const f of [OFFLINE, STARTED, LOG]) fs.rmSync(f, { force: true });
});
test.setTimeout(240_000);

type Agent = { id: string; detected: boolean; signedIn: boolean; installable?: boolean; unsure?: boolean; models?: unknown[] };
const models = (id: string) => [{ id: `${id}-m`, name: `${id} model`, default: true, efforts: ['low'], defaultEffort: 'low' }];
const READY: Agent = { id: 'claude', detected: true, signedIn: true, models: models('claude') };
const machine = (name: string, harnesses: Agent[], o: object = {}) => ({
  id: `ssh:me@${name}`,
  name,
  address: `me@${name}`,
  socketPath: '/h/host.sock',
  hostKey: 'ab'.repeat(16),
  capabilities: { shell: true },
  harnesses,
  // read when the registry file is written (#3548)
  get lastHeartbeat() {
    return Date.now();
  },
  setup: '',
  ...o,
});
const setup = (hosts: object[], agents: Agent[], env: Record<string, string> = {}) => ({
  harnesses: 'claude' as const,
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_LOG: LOG,
    FAKE_HOST_OFFLINE: OFFLINE,
    FAKE_HOST_CHATS_SOCK: SOCK,
    FAKE_HOST_HARNESSES: JSON.stringify(agents),
    PATH: withPath([FAKE_SSH_BIN]),
    ...env,
  },
  seed: { uiState: { prefs: { autoUpdate: false } }, userData: { 'host-registry.json': { version: 1, hosts } } },
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const runOn = (page: Page) => page.locator('button.host-ctx');
const logged = () => readJsonLineLog(LOG) as { method: string; params: Record<string, any> }[];

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** The new chat's Run on chip: pick a machine by name. A machine that answers then opens its folder picker, which is closed. */
async function pickMachine(page: Page, name: string, answers = true) {
  await runOn(page).click();
  await page.getByRole('menu', { name: 'My machines' }).getByRole('menuitemradio').filter({ hasText: name }).click();
  await expect(runOn(page)).toHaveAttribute('aria-label', new RegExp(`^Run on: ${name}`));
  if (!answers) return;
  const dialog = page.getByRole('dialog', { name: `Folder on ${name}` });
  await dialog.getByRole('button', { name: 'Close' }).click({ timeout: 45_000 });
  await expect(dialog).toHaveCount(0);
}

// what the window showed when a test failed, in the job log: the runners' reports are not downloaded
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const rows = await page.evaluate(() => (window as any).native.host.list()).catch((e: Error) => e.message);
  console.log(
    `SNAPSHOT ${info.title}\n${(await page.locator('body').ariaSnapshot()).slice(-4000)}\nROWS ${JSON.stringify(rows).slice(0, 1500)}`,
  );
});

async function pickFolder(page: Page, name: string) {
  await page.locator('.ctxbar .ctx-btn').first().click();
  await page.getByText(`Folder on ${name}…`).click({ timeout: 45_000 });
  const dialog = page.locator('.dialog');
  await expect(dialog.locator('.host-picker-path')).toHaveText(ROOT, { timeout: 45_000 });
  await dialog.locator('.host-picker-open', { hasText: 'app' }).click();
  await expect(dialog.locator('.host-picker-path')).toHaveText(FOLDER);
  await dialog.getByRole('button', { name: 'Use this folder' }).click();
  await expect(dialog).toHaveCount(0);
}

/** A machine with no usable model for the draft opens the picker on its harness list. */
async function openPicker(page: Page) {
  await page.getByRole('button', { name: 'Select model', exact: true }).click();
  await expect(page.locator('.hp-harnesses')).toBeVisible({ timeout: 45_000 });
}

const emit = (harness: Harness, channel: string, value: unknown) =>
  harness.app.evaluate(
    ({ BrowserWindow }, [c, v]) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(c as string, v);
    },
    [channel, value] as const,
  );

test.describe('an agent the machine lacks', () => {
  const MISSING: Agent[] = ['claude', 'codex'].map((id) => ({ id, detected: false, signedIn: false, installable: true }));
  test.use(setup([machine('box', [READY])], MISSING));

  test('the note above the composer installs, cancels and retries; the picker row and the Switch host dialog install too', async ({
    harness,
  }) => {
    const page = harness.page;
    const install = await tapIpc(harness, 'host:agentInstall', { value: { value: null } });
    const cancel = await tapIpc(harness, 'host:agentInstallCancel', { value: { value: null } });
    const progress = (state: string) =>
      emit(harness, 'host:agentInstall', {
        hostId: 'ssh:me@box',
        harness: 'codex',
        state,
        line: '',
        error: state === 'failed' ? 'npm failed' : null,
      });

    await pickMachine(page, 'box');
    const note = page.locator('[data-host-agent-note]');
    await note.getByRole('button', { name: 'Install on box' }).click({ timeout: 45_000 });
    await install.expectCall(['ssh:me@box', 'codex']);
    await progress('running');
    await note.getByRole('button', { name: 'Cancel' }).click();
    await cancel.expectCall(['ssh:me@box', 'codex']);
    await progress('failed');
    await note.getByRole('button', { name: 'Retry' }).click();
    await install.expectCall(['ssh:me@box', 'codex']);
    await progress('cancelled');

    await openPicker(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).getByRole('menuitem', { name: 'Install on box' }).click();
    await install.expectCall(['ssh:me@box', 'claude']);
  });

  test('Switch host offers Install on the machine for the chat agent', async ({ harness }) => {
    const page = harness.page;
    const install = await tapIpc(harness, 'host:agentInstall', { value: { value: null } });
    await send(page, 'hello');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 45_000 });
    await page.getByRole('button', { name: /^Host: This Mac/ }).click();
    await page
      .getByRole('menu', { name: 'My machines' })
      .getByRole('menuitem', { name: /Switch host/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Switch host' });
    await dialog.getByRole('radio', { name: /box/ }).click({ force: true });
    await dialog.getByRole('button', { name: 'Install Claude Code on box' }).click({ timeout: 45_000 });
    await install.expectCall(['ssh:me@box', 'claude']);
  });
});

test.describe('an agent signed out, another the Host could not check', () => {
  const AGENTS: Agent[] = [
    { id: 'claude', detected: true, signedIn: false },
    { id: 'gemini', detected: true, signedIn: false, unsure: true },
  ];
  test.use(setup([machine('box', AGENTS)], AGENTS));

  test('the picker row Retry asks the machine again and Switch host signs in there', async ({ harness }) => {
    const page = harness.page;
    const check = await tapIpc(harness, 'host:check');
    await send(page, 'hello');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 45_000 });
    await page.getByRole('button', { name: /^Host: This Mac/ }).click();
    await page
      .getByRole('menu', { name: 'My machines' })
      .getByRole('menuitem', { name: /Switch host/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Switch host' });
    await dialog.getByRole('radio', { name: /box/ }).click({ force: true });
    await dialog.getByRole('button', { name: 'Sign in to Claude Code on box' }).click({ timeout: 45_000 });
    await expect
      .poll(() =>
        logged()
          .filter((c) => c.method === 'host.login')
          .map((c) => c.params.harness),
      )
      .toContain('claude');
    // the pressed button is gone, and the keyboard with it: Escape still closes the dialog
    await expect(dialog.getByRole('button', { name: 'Cancel signing in to Claude Code on box' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await pickMachine(page, 'box');
    await openPicker(page);
    const before = (await check.calls()).length;
    await page
      .locator('.hp-harnesses .hp-row', { hasText: 'Gemini' })
      .getByRole('menuitem', { name: /^Check Gemini/ })
      .click();
    await expect.poll(async () => (await check.calls()).length).toBeGreaterThan(before);
  });
});

test.describe('a machine whose Host is stopped, one that does not answer', () => {
  test.use(
    setup([machine('stopped', [READY]), machine('quiet', [READY], { lastHeartbeat: Date.now() - 3_600_000 })], [READY], {
      FAKE_HOST_STOPPED: 'me@stopped',
      FAKE_HOST_STARTED: STARTED,
      FAKE_HOST_HANG: 'me@quiet',
    }),
  );

  test('the strip starts the Host and checks again, and Use This Mac leaves a machine Host no longer offers', async ({ harness }) => {
    const page = harness.page;
    const check = await tapIpc(harness, 'host:check');
    const strip = page.locator('.host-away-strip');

    await pickMachine(page, 'quiet', false);
    await strip.getByRole('button', { name: 'Check again' }).click({ timeout: 90_000 });
    await expect.poll(async () => (await check.calls()).length).toBeGreaterThan(0);

    await pickMachine(page, 'stopped');
    await strip.getByRole('button', { name: 'Start Host' }).click({ timeout: 90_000 });
    await expect(strip).toHaveCount(0, { timeout: 90_000 });
    expect(fs.existsSync(STARTED)).toBe(true);

    await emit(harness, 'host:access', false);
    await page.getByRole('button', { name: 'Use This Mac' }).click();
    await expect(page.getByRole('button', { name: 'Use This Mac' })).toHaveCount(0);
  });
});

test.describe('a machine that reports no models', () => {
  test.use(
    setup([machine('old', []), machine('quiet', [], { lastHeartbeat: Date.now() - 3_600_000 })], [], {
      FAKE_HOST_BUILD: 'an-older-build',
      FAKE_HOST_HANG: 'me@quiet',
    }),
  );

  test('the note checks an offline machine again and updates an out-of-date Host', async ({ harness }) => {
    const page = harness.page;
    const check = await tapIpc(harness, 'host:check');
    const update = await tapIpc(harness, 'host:update', { value: { value: null } });
    const note = page.locator('.hp-note');

    await pickMachine(page, 'quiet', false);
    await openPicker(page);
    await note.getByRole('button', { name: 'Check again' }).click({ timeout: 90_000 });
    await expect.poll(async () => (await check.calls()).length).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await pickMachine(page, 'old');
    await openPicker(page);
    await note.getByRole('button', { name: 'Update the Host on old' }).click({ timeout: 90_000 });
    await update.expectCall(['ssh:me@old']);
  });
});

test.describe('a machine that asks for a newer MoPilot', () => {
  test.use(setup([machine('box', [READY])], [READY], { FAKE_HOST_FLOORS: JSON.stringify({ mac: '999.0.0' }) }));

  test('the card checks for updates', async ({ harness }) => {
    const page = harness.page;
    const updates = await tapIpc(harness, 'updates:check', { value: null });
    await pickFolder(page, 'box');
    await send(page, 'hello box');
    const card = page.locator('.update-needed');
    await expect(card).toContainText('Update MoPilot on this Mac.', { timeout: 45_000 });
    await card.getByRole('button', { name: 'Check for updates' }).click();
    await expect.poll(async () => (await updates.calls()).length).toBeGreaterThan(0);
  });
});

test.describe('a chat on a machine whose Host is older', () => {
  test.use(setup([machine('box', [READY])], [READY], { FAKE_HOST_BUILD: 'an-older-build' }));

  test('the notice updates the Host, a picture is asked again, and the Files pane reads, expands, drags and updates', async ({
    harness,
  }) => {
    const page = harness.page;
    const update = await tapIpc(harness, 'host:update', { value: { value: null } });
    const picture = await tapIpc(harness, 'host:picture', { value: { value: { retry: 'box' } } });
    await pickFolder(page, 'box');
    await send(page, 'hello box');
    await expect(page.getByRole('main').getByText('fake-host: hello box', { exact: true })).toBeVisible({ timeout: 45_000 });

    await page.locator('.machine-folder-note').getByRole('button', { name: 'Update the Host on box' }).click();
    await update.expectCall(['ssh:me@box']);

    // read back from history, the picture comes from the machine
    await page.reload();
    await page.locator('.side-row', { hasText: 'hello box' }).first().click();
    const missing = page.locator('.user-image-missing');
    await expect(missing).toContainText("Couldn't load the picture", { timeout: 45_000 });
    await picture.always({
      value: {
        value: {
          picture: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        },
      },
    });
    await missing.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('img.user-image')).toBeVisible();

    await harness.app.evaluate(({ Menu }) => {
      const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const i of items) {
          if (i.label === 'Toggle Navigation Panel') return i;
          const sub = i.submenu && find(i.submenu.items);
          if (sub) return sub;
        }
      };
      find(Menu.getApplicationMenu()!.items)!.click();
    });
    const tree = page.locator('.files-tree');
    await expect(tree.locator('.file-node-name')).toHaveText(['src', 'README.md'], { timeout: 45_000 });
    await tree.locator('.file-node', { hasText: 'src' }).click();
    await expect(tree.locator('.file-node-name')).toHaveText(['src', 'index.ts', 'README.md']);
    await tree.locator('.file-node', { hasText: 'index.ts' }).click();
    await expect(page.locator('.remote-file-text')).toContainText('inside src');

    fs.writeFileSync(path.join(FOLDER, 'zz-new.txt'), 'new\n');
    fs.writeFileSync(path.join(FOLDER, 'src', 'index.ts'), 'export const where = "read again";\n');
    await page.getByRole('button', { name: 'Read again' }).click();
    await expect(tree.locator('.file-node-name')).toHaveText(['src', 'index.ts', 'README.md', 'zz-new.txt']);
    await expect(page.locator('.remote-file-text')).toContainText('read again');

    await tree.locator('.file-node', { hasText: 'README.md' }).dragTo(composer(page));
    await expect(composer(page)).toContainText('README.md');

    const read = await tapIpc(harness, 'host:fsTree', {
      value: { error: { message: 'Update the Host on box to see files.', code: 'host_outdated' } },
    });
    await page.getByRole('button', { name: 'Read again' }).click();
    await expect.poll(async () => (await read.calls()).length).toBeGreaterThan(0);
    await tree.getByRole('button', { name: 'Update the Host on box' }).click();
    await update.expectCall(['ssh:me@box']);
    fs.rmSync(path.join(FOLDER, 'zz-new.txt'));
  });
});
