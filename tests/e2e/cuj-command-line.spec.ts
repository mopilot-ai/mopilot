// CUJ command line, on the hosted Mac at shipped defaults: nothing listens until the user presses Install in Settings → General; the first command asks, naming who and where; Deny and Allow do what the docs say; a chat the command line starts is never in Full access and its message shows its mark, also after a restart; the Terminal panel and an agent's own shell are refused without a question, and a command an agent detached from its shell is asked about; Remove, a quit and a kill each leave a plain answer and no hang.
// e2e-covers: src/components/pages/settings/CommandLineRow.tsx src/components/thread/view/ViaCliMark.tsx electron/app/commandLine.cjs electron/cli/server.cjs
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { claudeProject, send, transcript } from './fixtures/linkedFamily';
import { openSettingsSection } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

// the peer check and the private socket this drives are the macOS ones
test.skip(process.platform !== 'darwin', 'drives the command line over its macOS socket');
// the flag is set here, not taken from a default: the server turns it on for a channel at a time
test.use({
  harnesses: 'claude',
  env: { MOPILOT_FLAGS: 'cli.enabled=1' },
  seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, permission: 'full-access' } } },
});

const BIN = path.resolve(__dirname, '../../host/bin/mopilot.mjs');
const QUESTION = 'Allow a command line to control MoPilot?';
type Result = { code: number; out: any; raw: string };

const endpointOf = (h: Harness) => path.join(h.dir, 'userData', 'cli', 'endpoint.json');
const choiceOf = (h: Harness) => path.join(h.dir, 'userData', 'cli-installed.json');

/** `mopilot <args> --json` from a shell outside the app (this test runner is not a child of MoPilot). */
const mopilot = (h: Harness, ...args: string[]) =>
  new Promise<Result>((resolve) => {
    execFile(
      process.execPath,
      [BIN, ...args, '--json'],
      { env: { ...process.env, MOPILOT_CLI_ENDPOINT: endpointOf(h) }, timeout: 60_000 },
      (error, stdout, stderr) => {
        const raw = stdout || stderr;
        let out: any = {};
        try {
          out = JSON.parse(stdout || '{}');
        } catch {
          out = { stderr };
        }
        resolve({ code: Number(error?.code ?? 0), out, raw });
      },
    );
  });

/** Stands in for the native dialog in main: records every question's options and answers `answer(question)` (0 Deny, 1 Allow). */
async function answerQuestions(h: Harness, response: 0 | 1) {
  await h.app.evaluate(({ dialog }, r) => {
    const g = globalThis as any;
    g.__cliQuestions = [];
    g.__cliResponse = r;
    const real = dialog.showMessageBox.bind(dialog) as (...args: any[]) => Promise<any>;
    dialog.showMessageBox = (async (...args: any[]) => {
      const options = args.at(-1);
      if (options?.message !== 'Allow a command line to control MoPilot?') return real(...args);
      g.__cliQuestions.push({
        message: options.message,
        detail: options.detail,
        buttons: options.buttons,
        defaultId: options.defaultId,
        cancelId: options.cancelId,
      });
      return { response: g.__cliResponse, checkboxChecked: false };
    }) as any;
  }, response);
}
const setAnswer = (h: Harness, response: 0 | 1) => h.app.evaluate((_, r) => void ((globalThis as any).__cliResponse = r), response);
const questions = (h: Harness): Promise<any[]> => h.app.evaluate(() => (globalThis as any).__cliQuestions ?? []);

const commandRow = (page: Page) => page.locator('.settings-row', { hasText: 'mopilot command' });
/** A chat's sidebar row by its id: the title changes once its agent has named it. */
const chatRow = (page: Page, id: string) => page.locator(`.sidebar [data-sidebar-chat="${id}"]`).first();
/** A photo of Settings with the command line row in view (it is far down the page), in both themes. */
const shootRow = async (page: Page, app: Harness['app'], name: string) => {
  await commandRow(page).scrollIntoViewIfNeeded();
  await shootBoth(page, app, name);
};
async function openGeneral(page: Page) {
  if (!(await page.locator('.settings-nav').isVisible())) {
    await page.locator('.sidebar-title').first().click();
    await page.getByRole('menuitem', { name: /^Settings\b/ }).click();
  }
  await openSettingsSection(page, 'general');
}

test('the command line: opt in, ask, cap, mark, refuse the agent, and Remove', async ({ harness }, testInfo) => {
  const { page, app } = harness;
  await claudeProject(page, harness, 'cli-cuj');
  await send(page, 'hello there');
  await expect(transcript(page).getByText('fake-claude: hello there', { exact: true })).toBeVisible();

  // (a) before Install: no socket, no token, no endpoint file, and the command says so
  expect(fs.existsSync(endpointOf(harness))).toBe(false);
  expect(fs.existsSync(path.join(harness.dir, 'userData', 'cli', 'token'))).toBe(false);
  const before = await mopilot(harness, 'chat', 'list');
  expect(before.code, before.raw).toBe(3);
  expect(before.out.error.code).toBe('not_running');
  expect(before.out.error.message).toMatch(/not installed or was removed/);

  // (b) Install from Settings, General
  await openGeneral(page);
  await expect(commandRow(page)).toContainText('Each terminal needs your OK first');
  await shootRow(page, app, 'command-line-row-not-installed');
  await page.getByRole('button', { name: 'Install command line tool', exact: true }).click();
  await expect(commandRow(page).getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await shootRow(page, app, 'command-line-row-installed');
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 30_000 }).toBe(true);
  // main's own record of the choice is sealed: it is not readable as a setting
  expect(fs.existsSync(choiceOf(harness))).toBe(true);
  expect(fs.readFileSync(choiceOf(harness), 'utf8')).not.toContain('installed');

  // the first command asks; Deny is the documented exit code and nothing ran
  await answerQuestions(harness, 0);
  const denied = await mopilot(harness, 'chat', 'list');
  expect(denied.code, denied.raw).toBe(4);
  const [asked] = await questions(harness);
  expect(asked.message).toBe(QUESTION);
  expect(asked.buttons).toEqual(['Deny', 'Allow for 15 minutes']);
  expect([asked.defaultId, asked.cancelId]).toEqual([0, 0]);
  expect(asked.detail).toMatch(/^Started by: .*node/);
  expect(asked.detail).toContain('\nIn: ');
  expect(asked.detail).toContain(
    'Allow only if you just ran mopilot yourself. This terminal can then use it for 15 minutes. Chats with Full access carry out its messages without asking.',
  );
  // a Deny stands for its terminal session until the endpoint closes: Remove and Install again, and now Allow
  await commandRow(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(commandRow(page).getByRole('button', { name: 'Install command line tool', exact: true })).toBeVisible();
  await expect.poll(() => fs.existsSync(endpointOf(harness))).toBe(false);
  await page.getByRole('button', { name: 'Install command line tool', exact: true }).click();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 30_000 }).toBe(true);
  await setAnswer(harness, 1);
  const allowed = await mopilot(harness, 'chat', 'list');
  expect(allowed.code, allowed.raw).toBe(0);
  // Allow works, and the next command does not ask
  const asks = (await questions(harness)).length;
  const listed = await mopilot(harness, 'chat', 'list');
  expect(listed.code, listed.raw).toBe(0);
  expect((await questions(harness)).length).toBe(asks);

  await page.getByRole('button', { name: 'Back to app' }).click();
  // (c) a new chat while the default is Full access: not in Full access, and the command prints what it got
  const started = await mopilot(harness, 'chat', 'new', '--harness', 'claude', 'plan the rollout');
  expect(started.code, started.raw).toBe(0);
  expect(started.out.result.access).toBe('Approve for me');
  // the id is all a script's `$(mopilot chat new …)` gets on stdout
  const plain = await new Promise<string>((resolve) =>
    execFile(
      process.execPath,
      [BIN, 'chat', 'new', '--harness', 'claude', 'second plan'],
      { env: { ...process.env, MOPILOT_CLI_ENDPOINT: endpointOf(harness) }, timeout: 60_000 },
      (_e, stdout, stderr) => resolve(`${stdout}|${stderr}`),
    ),
  );
  expect(plain).toMatch(/^[^\s|]+\n\|Access: Approve for me\n$/);
  await expect.poll(() => harness.claudeLog().find((e: any) => e.kind === 'turn' && e.text.startsWith('plan the rollout'))).toBeTruthy();
  const turn = harness.claudeLog().find((e: any) => e.kind === 'turn' && e.text.startsWith('plan the rollout')) as any;
  expect(turn.mode).not.toBe('bypassPermissions');

  // (d) the message shows its mark, in the chat as it runs (after a restart: the next test)
  const chat: string = started.out.result.chatId;
  await chatRow(page, chat).click();
  await expect(page.locator('[data-kind="via-cli"]').first()).toHaveText('via command line');
  await shootBoth(page, app, 'command-line-marked-message');
  await send(page, 'typed in the app');
  await expect(transcript(page).getByText('fake-claude: typed in the app', { exact: true })).toBeVisible();
  expect(await page.locator('[data-kind="via-cli"]').count()).toBe(1);
  expect(chat).toBeTruthy();

  // (e) the agent's own shell: refused after the right hello, with no question
  const note = path.join(harness.dir, 'agent-shell.json');
  const before_e = (await questions(harness)).length;
  await send(page, `CLISHELL ${endpointOf(harness)} ${note}`);
  await expect(transcript(page).getByText('[cli: shell]')).toBeVisible({ timeout: 60_000 });
  const shell = JSON.parse(fs.readFileSync(note, 'utf8'));
  expect(shell.code).toBe(4);
  expect((await questions(harness)).length).toBe(before_e);

  // (f) a child of the agent's shell that detached itself is not recognized as the agent's: the question appears and names it, and nothing runs without Allow
  await setAnswer(harness, 0);
  const detached = path.join(harness.dir, 'agent-detached.json');
  await send(page, `CLIDETACH ${endpointOf(harness)} ${detached}`);
  await expect.poll(async () => (await questions(harness)).length, { timeout: 60_000 }).toBeGreaterThan(before_e);
  const q = (await questions(harness)).at(-1);
  expect(q.message).toBe(QUESTION);
  await expect.poll(() => fs.existsSync(detached), { timeout: 60_000 }).toBe(true);
  expect(JSON.parse(fs.readFileSync(detached, 'utf8')).error.code).toBe('unauthorized');
  const stillHere = (await mopilot(harness, 'chat', 'list')).out.result?.chats?.length ?? 0;
  expect(stillHere).toBeGreaterThan(0);
  await setAnswer(harness, 1);

  // (g) Remove: the socket and files are gone and the command says so plainly
  await openGeneral(page);
  await commandRow(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(commandRow(page).getByRole('button', { name: 'Install command line tool', exact: true })).toBeVisible();
  await expect.poll(() => fs.existsSync(endpointOf(harness))).toBe(false);
  expect(fs.existsSync(path.join(harness.dir, 'userData', 'cli', 'token'))).toBe(false);
  expect(fs.existsSync(choiceOf(harness))).toBe(false);
  const removed = await mopilot(harness, 'chat', 'list');
  expect(removed.code, removed.raw).toBe(3);
  expect(removed.out.error.message).toMatch(/not installed or was removed/);
  await testInfo.attach('removed', { body: removed.raw });
});

test('the row says whose command is in the way: another edition’s, and a link', async ({ harness }) => {
  const { page, app, dir } = harness;
  await claudeProject(page, harness, 'cli-states');
  const bin = path.join(dir, 'home', '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const launcher = path.join(bin, 'mopilot');
  const mark = 'Installed by MoPilot (Settings > General > Command line tool).';
  fs.writeFileSync(
    launcher,
    `#!/bin/sh\n# mopilot: ${mark}\nMOPILOT_CLI_ENDPOINT='/Users/x/Library/Application Support/MoPilot Dogfood/cli/endpoint.json'\nexec node x\n`,
    { mode: 0o755 },
  );
  await openGeneral(page);
  await expect(commandRow(page)).toContainText('belongs to MoPilot Dogfood');
  await expect(page.getByRole('button', { name: 'Install command line tool', exact: true })).toBeDisabled();
  await shootRow(page, app, 'command-line-row-other-edition');
  fs.rmSync(launcher);
  fs.symlinkSync(path.join(dir, 'home'), launcher);
  await page.reload();
  await openGeneral(page);
  await expect(commandRow(page)).toContainText('is a link');
  await shootRow(page, app, 'command-line-row-link');
  // nothing was written through it, and nothing listens
  expect(fs.existsSync(endpointOf(harness))).toBe(false);
});

test('the Terminal panel is the app’s own shell: refused without a question', async ({ harness }) => {
  const { page, app, dir } = harness;
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(dir, 'home', f), '');
  await claudeProject(page, harness, 'cli-terminal');
  await openGeneral(page);
  await page.getByRole('button', { name: 'Install command line tool', exact: true }).click();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 30_000 }).toBe(true);
  await answerQuestions(harness, 1);
  await app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Toggle Terminal') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  const panel = page.locator('.bottom-panel');
  await expect(panel.locator('.bottom-tab')).toHaveCount(1);
  await panel.locator('.term-view').click();
  const out = path.join(dir, 'terminal-cli.txt');
  await page.keyboard.type(
    `MOPILOT_CLI_ENDPOINT='${endpointOf(harness)}' '${process.execPath}' '${BIN}' chat list --json > '${out}'; echo exit=$? >> '${out}'`,
  );
  await page.keyboard.press('Enter');
  await expect.poll(() => fs.existsSync(out) && fs.readFileSync(out, 'utf8').includes('exit='), { timeout: 60_000 }).toBe(true);
  expect(fs.readFileSync(out, 'utf8')).toContain('exit=4');
  expect(await questions(harness)).toEqual([]);
});

test('a card the command line raised says so', async ({ harness }) => {
  const { page, app } = harness;
  await claudeProject(page, harness, 'cli-card');
  await send(page, 'a first message');
  await expect(transcript(page).getByText('fake-claude: a first message', { exact: true })).toBeVisible();
  await openGeneral(page);
  await page.getByRole('button', { name: 'Install command line tool', exact: true }).click();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 30_000 }).toBe(true);
  await answerQuestions(harness, 1);
  const listed = await mopilot(harness, 'chat', 'list');
  expect(listed.code, listed.raw).toBe(0);
  const chat: string = listed.out.result.chats[0].id;
  await page.getByRole('button', { name: 'Back to app' }).click();
  // a chat in Full access runs a terminal command without a card, as the question said; this one asks first
  const access = page.getByRole('button', { name: 'Change permissions' });
  await access.click();
  await page.locator('.perm-item', { hasText: 'Ask for approval' }).click();
  await expect(access).toContainText('Ask for approval');
  // a terminal command it asks for needs the user's own Allow
  const run = mopilot(harness, 'terminal', 'run', '--chat', chat, 'echo from-the-command-line');
  const card = page.locator('.approval-card');
  await expect(card).toContainText('Asked by the command line.', { timeout: 60_000 });
  await shootBoth(page, app, 'command-line-asked-card');
  await card.getByRole('button', { name: /^Deny/ }).click();
  await run;
});

test('the choice and the mark survive a restart; a quit and a kill leave a clear answer and no hang', async ({ harness }) => {
  const { page } = harness;
  await claudeProject(page, harness, 'cli-restart');
  await openGeneral(page);
  await page.getByRole('button', { name: 'Install command line tool', exact: true }).click();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 30_000 }).toBe(true);
  await answerQuestions(harness, 1);
  const started = await mopilot(harness, 'chat', 'new', '--harness', 'claude', 'marked across a restart');
  expect(started.code, started.raw).toBe(0);

  // a restart keeps the choice: the command line listens again without a press, and the mark is still on the message
  await harness.relaunch();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 60_000 }).toBe(true);
  await answerQuestions(harness, 1);
  await expect(chatRow(harness.page, started.out.result.chatId)).toBeVisible({ timeout: 60_000 });
  // a command that names the chat answers without the app's session lists, which load after the window
  const again = await mopilot(harness, 'chat', 'stop', started.out.result.chatId);
  expect(again.code, again.raw).toBe(0);
  // and the list answers right after the restart too: it waits for each agent's own list, or names the one it lacks (#6568)
  const relisted = await mopilot(harness, 'chat', 'list');
  expect(relisted.code, relisted.raw).toBe(0);
  expect(
    relisted.out.result.chats.map((c: any) => c.id),
    relisted.raw,
  ).toContain(started.out.result.chatId);
  await chatRow(harness.page, started.out.result.chatId).click();
  await expect(harness.page.locator('[data-kind="via-cli"]').first()).toHaveText('via command line');

  // quit: the endpoint file goes with the app, and the command answers at once
  await harness.quit();
  const quit = await mopilot(harness, 'chat', 'list');
  expect(quit.code, quit.raw).toBe(3);
  expect(quit.out.error.code).toBe('not_running');

  // killed hard: the endpoint file is left behind with a dead pid, and the command still answers, with the same words
  await harness.relaunch();
  await expect.poll(() => fs.existsSync(endpointOf(harness)), { timeout: 60_000 }).toBe(true);
  const pid: number = await harness.app.evaluate(() => process.pid);
  process.kill(pid, 'SIGKILL');
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    })
    .toBe(false);
  const started0 = Date.now();
  const killed = await mopilot(harness, 'chat', 'list');
  expect(killed.code, killed.raw).toBe(3);
  expect(killed.out.error.message).toMatch(/not running/);
  expect(Date.now() - started0).toBeLessThan(15_000);
});
