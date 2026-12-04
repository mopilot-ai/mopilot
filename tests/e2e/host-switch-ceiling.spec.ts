// e2e-runner: bench
// #6104, the guard of #6083 (fixed in #6096) on a real Host over real ssh: a Claude Code chat on Full access, a switch to an ACP agent held, the machine's ceiling then lowered to Read-only by a second client, and a message that settles the switch. Nothing above Read-only reaches the new agent: its session is put on its read-only mode before the prompt, also when the ceiling drops while session/new is in flight, and an agent with no such mode refuses the switch.
// The isolated VM only (MOPILOT_ACCEPT_VM=1: it turns on sshd, and its user is `admin`), with fake agents. Named on the command line only.
// e2e-covers: electron/session/switchPermission.cjs electron/session/switchStarted.cjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { hostChatId } from '../../shared/host/chatIds.mjs';
import { DEFAULT_POLICY } from '../../shared/host/policy.mjs';
import { test, expect, FAKE_ACP, type Harness } from './fixtures/app';
import { logged, tail } from './fixtures/hostQuestion';
import { nodeCommand } from './fixtures/nodeCommand';
import { REMOTE_FOLDER, type RemoteHost, connectRemote, sshToSelf, startRemoteChat, startRemoteHost } from './fixtures/remoteHost';
import { asOtherClient, asOtherClientAsync, permissionSets } from './fixtures/secondClient';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');
test.skip(!process.env.MOPILOT_ACCEPT_VM, 'the isolated VM only (its user is `admin`): it turns on sshd and writes the ssh config');

// The fake ACP agent under a built-in id, so its modes have anchors on the Host (plan is read-only, yolo is full access):
// the Host's own `fake` agent has none, which makes it the target with no mode within a lower ceiling.
let kimiDir = '';
let kimiLog = '';
const select = (id: string, currentValue: string, values: string[]) => ({
  id,
  name: id,
  category: id,
  type: 'select',
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});
const PROFILE = {
  configOptions: [select('model', 'fake-1', ['fake-1']), select('mode', 'default', ['default', 'plan', 'auto', 'yolo'])],
};

let remote: RemoteHost;
test.setTimeout(10 * 60_000);
test.beforeAll(() => {
  fs.mkdirSync(REMOTE_FOLDER, { recursive: true });
  kimiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ceiling-kimi-'));
  kimiLog = path.join(kimiDir, 'kimi.jsonl');
  sshToSelf();
});
// a Host of its own for each test: its chats, its policy (back at the default) and its agents' logs
test.beforeEach(async () => {
  for (const file of [kimiLog, `${kimiLog}.hold-new`, `${kimiLog}.release`]) fs.rmSync(file, { force: true });
  const kimi = nodeCommand(path.join(kimiDir, 'bin'), 'kimi', FAKE_ACP, {
    FAKE_ACP_LOG: kimiLog,
    FAKE_ACP_STATE: path.join(kimiDir, 'state'),
    FAKE_ACP_PROFILE: JSON.stringify(PROFILE),
  });
  remote = await startRemoteHost({
    // the fake Codex too: the Host searches this machine's PATH, and a VM has real agents on it
    agents: { claude: true, codex: true, acp: 'in', acpModels: true, signedIn: ['kimi'] },
    env: { SAGE_ACP_BINS: JSON.stringify({ kimi }) },
  });
});
test.afterEach(() => remote?.stop());
test.afterAll(() => {
  fs.rmSync(REMOTE_FOLDER, { recursive: true, force: true });
  fs.rmSync(kimiDir, { recursive: true, force: true });
});

test.use({
  harnesses: 'both',
  env: { MOPILOT_HOST_DEV: '1', HOME: os.homedir() },
  seed: {
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            // the VM's user is `admin`: the seed is read with nothing else defined, so it is spelled out
            id: 'ssh:admin@localhost',
            name: 'localhost',
            address: 'admin@localhost',
            // where startRemoteHost puts the Host's socket (fixtures/remoteHost.ts REMOTE_SOCKET)
            socketPath: '/tmp/mm-remote-host/data/host.sock',
            capabilities: { shell: true },
            harnesses: [],
            // read when the seed is written, not when the worker loads this file (hostFixtureHeartbeat.invariant.test.ts)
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

const main = (page: Page) => page.getByRole('main');
const chip = (page: Page) => page.locator('.switch-chip');
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 90_000 });

let calls = 0;
/** The params every change of a chat carries, at the epoch the app writes at: a newer one would take the chat from the app. */
const effect = (chatId: string, rest: object) => ({
  chatId,
  epoch: 0,
  key: `ceiling-${++calls}-${Date.now()}`,
  ...rest,
});
const ceiling = (permissionMax: string): [string, object] => ['host.policy', { doc: { version: DEFAULT_POLICY.version, permissionMax } }];
const message = (chatId: string, text: string): [string, object] => ['chat.send', effect(chatId, { text })];

/** The first model of the machine's agent `label`, picked in the app's own list of the machine's agents. */
async function pickOnMachine(page: Page, label: string) {
  await page.getByRole('button', { name: 'Select model' }).click();
  const toList = page.getByRole('button', { name: 'Select harness and model' });
  if (await toList.isVisible().catch(() => false)) await toList.click();
  await page.locator('.hp-row', { has: page.locator('.hp-title', { hasText: new RegExp(`^${label}$`) }) }).hover();
  await page.getByRole('menuitemradio').first().click();
}

/** A Claude Code chat on the machine, set to Full access; its id on the Host. */
async function fullAccessChat({ page }: Harness, first: string) {
  await connectRemote(page, remote, 'claude');
  await startRemoteChat(page, 'Claude Code', first, false, async () => {
    await pickOnMachine(page, 'Claude Code');
    await page.keyboard.press('Escape');
  });
  await expect(main(page)).toContainText(`fake-claude: ${first}`, {
    timeout: 120_000,
  });
  await idle(page);
  const row = page.locator('[data-shortcut-recents] [data-sidebar-chat]').first();
  const chatId = hostChatId((await row.getAttribute('data-sidebar-chat')) ?? '');
  expect(chatId).not.toBe('');
  // set by another client: the app's own pick reaches the Host only with its next message
  asOtherClient(remote, [['chat.permit', effect(chatId, { value: 'full-access' })]]);
  expect(permissionSets(remote).at(-1), "the Host's own record of the chat's mode").toBe('full-access');
  return chatId;
}

/** Hold a switch to the machine's Kimi Code (the fake agent with anchored modes) in the app's own picker. */
async function holdKimi(page: Page) {
  await pickOnMachine(page, 'Kimi Code');
  await expect(chip(page)).toContainText(/Next message continues on\s*Kimi Code/i, { timeout: 30_000 });
}

/** Every line an agent was sent (`in`) and sent back (`out`). */
const wire = (log: string) => (fs.existsSync(log) ? logged(log).filter((l) => l.kind === 'in' || l.kind === 'out') : []);
const received = (log: string, method: string) => wire(log).filter((l) => l.kind === 'in' && l.msg.method === method);
const promptsWith = (log: string, text: string) =>
  received(log, 'session/prompt').filter((l) => JSON.stringify(l.msg.params).includes(text));

/** The message reached Kimi on its read-only mode, and no mode above it was ever asked of the agent. */
async function ranReadOnly(page: Page, text: string) {
  const why = () => `kimi: ${tail(kimiLog)} / host: ${tail(remote.hostLog)}`;
  await expect
    .poll(() => promptsWith(kimiLog, text).length, {
      timeout: 90_000,
      message: why(),
    })
    .toBe(1);
  // the agent's own account of the session it answered from (SETTINGS)
  await expect(main(page)).toContainText(/\[mode: [^\]]*"mode":"plan"/, {
    timeout: 90_000,
  });
  await idle(page);
  const [prompt] = promptsWith(kimiLog, text);
  const modes = received(kimiLog, 'session/set_config_option').filter((l) => l.msg.params.configId === 'mode');
  expect(
    modes.map((l) => l.msg.params.value),
    `every mode asked of the agent; ${why()}`,
  ).toEqual(['plan']);
  expect(modes[0].msg.params.sessionId).toBe(prompt.msg.params.sessionId);
  expect(modes[0].at, 'the mode was set before the message was prompted').toBeLessThanOrEqual(prompt.at);
  await expect(main(page).locator('.switch-divider'), 'the switch settled').toHaveCount(1);
  await expect(chip(page)).toHaveCount(0);
}

test('a switch held on a Full access chat settles on the read-only mode when the ceiling was lowered after the hold', async ({
  harness,
}) => {
  const page = harness.page;
  const chatId = await fullAccessChat(harness, 'first-held');
  await holdKimi(page);
  asOtherClient(remote, [ceiling('read-only'), message(chatId, 'SETTINGS held-then-lowered')]);
  await ranReadOnly(page, 'held-then-lowered');
});

test('a ceiling lowered while the new agent session is still starting holds for the message that settles the switch', async ({
  harness,
}) => {
  const page = harness.page;
  const chatId = await fullAccessChat(harness, 'first-inflight');
  await holdKimi(page);
  const before = received(kimiLog, 'session/new').length;
  fs.writeFileSync(`${kimiLog}.hold-new`, '');
  // the ceiling still allows Full access when the message is sent
  const sent = asOtherClientAsync(remote, [message(chatId, 'SETTINGS lowered-in-flight')]);
  sent.catch(() => undefined); // awaited below
  await expect
    .poll(() => fs.existsSync(`${kimiLog}.hold-new`), {
      timeout: 60_000,
      message: tail(kimiLog),
    })
    .toBe(false);
  const held = received(kimiLog, 'session/new');
  expect(held.length).toBe(before + 1);
  expect(held.at(-1)!.msg.params.cwd, "the held session is the chat's").toBe(fs.realpathSync(REMOTE_FOLDER));
  asOtherClient(remote, [ceiling('read-only')]);
  expect(received(kimiLog, 'session/prompt'), 'nothing was prompted while the session was starting').toHaveLength(0);
  fs.writeFileSync(`${kimiLog}.release`, '');
  await sent;
  await ranReadOnly(page, 'lowered-in-flight');
});

test('an agent with no mode within the lowered ceiling refuses the switch, and the choice stays held until the ceiling allows it', async ({
  harness,
}) => {
  const page = harness.page;
  const chatId = await fullAccessChat(harness, 'first-refused');
  // the machine's own test agent is never listed in the picker: another client holds the switch, as a phone does
  asOtherClient(remote, [['chat.switch', effect(chatId, { harness: 'acp:fake' })]]);
  await expect(chip(page)).toContainText(/Next message continues on/i, {
    timeout: 30_000,
  });
  expect(() => asOtherClient(remote, [ceiling('read-only'), message(chatId, 'SETTINGS refused-above')])).toThrow(
    /has no mode within this machine's limit \(Read-only\)/,
  );
  expect(promptsWith(remote.acpLog, 'refused-above'), 'the refused message never reached the agent').toHaveLength(0);

  // the owner allows Full access again: the choice is still held, and settles with the next message
  asOtherClient(remote, [ceiling('full-access'), message(chatId, 'SETTINGS allowed-again')]);
  await expect
    .poll(() => promptsWith(remote.acpLog, 'allowed-again').length, {
      timeout: 90_000,
      message: tail(remote.acpLog),
    })
    .toBe(1);
  await expect(main(page)).toContainText('fake-acp: ', { timeout: 90_000 });
  await idle(page);
  await expect(main(page).locator('.switch-divider')).toHaveCount(1);
  await expect(chip(page)).toHaveCount(0);
});
