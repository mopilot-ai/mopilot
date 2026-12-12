// e2e-runner: bench
// A chat on a machine moved from Claude Code to Codex names Codex on Codex's own approval card (#6077): the chat keeps its id (acp:host-claude:…) after the switch, and the card used to name the agent the id was made for ("Allow Claude Code to run this command?").
// The real Mac app against a real Host process over real ssh (this runner's sshd and the app's ssh tunnel) with the repo's fake Claude Code and fake Codex; the fake Codex asks to run a command when a message says "approve".
// It turns on sshd and writes the user's ssh config, so it runs only on a CI runner. Named on the command line only: `node scripts/ci-cuj.mjs --spec tests/e2e/host-machine-switch-label.spec.ts`.
import fs from 'node:fs';
import os from 'node:os';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { send } from './fixtures/mm3Journey';
import { REMOTE_FOLDER, type RemoteHost, connectRemote, sshToSelf, startRemoteChat, startRemoteHost } from './fixtures/remoteHost';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');
test.skip(!process.env.GITHUB_ACTIONS, 'a runner only: it turns on sshd and writes the ssh config');

const HOME = os.homedir();
let remote: RemoteHost;

test.setTimeout(8 * 60_000);
test.beforeAll(async () => {
  fs.mkdirSync(REMOTE_FOLDER, { recursive: true });
  sshToSelf();
  remote = await startRemoteHost({ agents: { claude: true, codex: true, acp: 'in', acpModels: true } });
});
test.afterAll(() => {
  remote?.stop();
  fs.rmSync(REMOTE_FOLDER, { recursive: true, force: true });
});
test.use({
  harnesses: 'codex',
  acp: { kimi: {} },
  env: { MOPILOT_HOST_DEV: '1', HOME },
  seed: {
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:runner@localhost',
            name: 'localhost',
            address: 'runner@localhost',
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
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 120_000 });
const card = (page: Page) => page.locator('.approval-card');

test('Claude Code → Codex on a machine: Codex’s approval card names Codex, not the agent the chat started on', async ({ harness }) => {
  const page = harness.page;
  await connectRemote(page, remote, 'claude');
  await startRemoteChat(page, 'Kimi Code', 'first-label');
  await expect(main(page)).toContainText('fake-claude: first-label', { timeout: 120_000 });
  await idle(page);
  const chat = await page.locator('[data-shortcut-recents] [data-sidebar-chat^="acp:"]').first().getAttribute('data-sidebar-chat');
  expect(chat, 'the chat is named for the agent it started on').toMatch(/^acp:host-claude:/);

  // move it to Codex; the next message settles the switch, and the fake Codex asks to run a command
  await page.getByRole('button', { name: 'Select model' }).click();
  const toList = page.getByRole('button', { name: 'Select harness and model' });
  if (await toList.isVisible().catch(() => false)) await toList.click();
  await page.locator('.hp-row', { has: page.locator('.hp-title', { hasText: /^Codex$/ }) }).hover();
  await page.getByRole('menuitemradio').first().click();
  await expect(page.locator('.switch-chip')).toContainText(/Next message continues on\s*Codex/i);
  // the first message on Codex carries the handoff (whose words the fake answers on its own), so it only settles the switch
  await send(page, 'moved-label');
  await expect(main(page).locator('.switch-divider')).toHaveCount(1, { timeout: 120_000 });
  await idle(page);
  await expect(page.locator('.switch-chip')).toHaveCount(0);
  await send(page, 'approve-label');

  await expect(card(page)).toBeVisible({ timeout: 120_000 });
  const message = (await card(page).locator('.approval-message').innerText()).trim();
  console.log(`LABEL-6077 approval message after the switch: ${message}`);
  fs.mkdirSync('/tmp/switch-label', { recursive: true });
  const body = await page.screenshot({ path: '/tmp/switch-label/codex-approval.png' });
  await test.info().attach('codex-approval.png', { body, contentType: 'image/png' });
  expect(message).toMatch(/^Allow Codex to run/);
  expect(message).not.toContain('Claude Code');

  await page.keyboard.press('1');
  await idle(page);
  // the same chat, still under its first id
  expect(await page.locator('[data-shortcut-recents] [data-sidebar-chat^="acp:"]').first().getAttribute('data-sidebar-chat')).toBe(chat);
});
