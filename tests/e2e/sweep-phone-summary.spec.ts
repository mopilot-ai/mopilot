// Bug bash: the session Summary's More menu and its Changes, Connectors, Background tasks, Pull requests and Servers
// sections. Every row is pressed and held to what the person sees change, or to what reaches main.
// e2e-runner: nightly
// e2e-covers: src/components/panels/SummaryPanel.tsx src/components/panels/SummaryPhone.tsx src/components/panels/PullRequestRow.tsx src/components/panels/SummaryConnectorRows.tsx src/components/panels/SummaryConnectors.tsx src/components/panels/SummaryBackgroundTasks.tsx src/components/panels/SummaryPullRequests.tsx src/components/panels/SummaryServers.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { pushSession } from './fixtures/sessionPush';
import { sent, stand } from './fixtures/standIpc';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-summary-'));
const prState = path.join(tmp, 'pr.json');
fs.writeFileSync(prState, JSON.stringify({ state: 'CLOSED' }));
const { dir: BIN } = fakeGhBin(path.join(tmp, 'bin'), { FAKE_GH_STATE_FILE: prState });
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const open = { harnesses: 'claude' as const, seed: { uiState: { summaryOpen: true, prefs: { openDestination: 'vscode' } } } };
const summary = (page: Page) => page.locator('.summary-panel');
const chatId = async (page: Page) => (await page.locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat'))!;
async function unfold(section: Locator) {
  await expect(section).toBeVisible();
  if ((await section.getAttribute('open')) === null) await section.locator('summary').click();
  await expect(section).toHaveAttribute('open', '');
}
async function menuItem(page: Page, name: string | RegExp) {
  await summary(page).getByRole('button', { name: 'Session actions', exact: true }).click();
  await page.getByRole('menuitem', { name }).click();
}

test.describe('the More menu, servers and tasks', () => {
  test.use(open);

  test('open in the editor, connect a phone, stop and dismiss servers, open tasks, show more', async ({ page, harness }) => {
    const { repo } = await addSweepProject(harness, false);
    await stand(harness, { 'shell:openIn': '' });
    await chat(page);

    await menuItem(page, 'Open in VS Code');
    await expect.poll(async () => (await sent(harness, 'shell:openIn')).at(-1)).toEqual(['vscode', repo]);

    await stand(harness, { 'remoteSettings:state': { visible: true, signedIn: true, devices: [] } });
    await menuItem(page, 'Connect your phone');
    const pairing = page.getByRole('dialog');
    await expect(pairing).toContainText(/phone/i);
    await page.keyboard.press('Escape');
    await expect(pairing).toHaveCount(0);
    await stand(harness, { 'remoteSettings:state': { visible: true, signedIn: true, devices: [{ id: 'p1', name: 'Phone' }] } });
    await menuItem(page, 'Add another phone');
    await expect(pairing).toContainText(/phone/i);
    await page.keyboard.press('Escape');
    await expect(pairing).toHaveCount(0);

    await servers(harness);
    const chatIdNow = await chatId(page);
    await harness.app.evaluate(
      ({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send('previews:changed', { chatId: id }),
      chatIdNow,
    );
    const rail = summary(page).locator('.summary-servers');
    await unfold(rail);
    await expect(rail.locator('.summary-task')).toHaveCount(4);
    await rail.getByRole('button', { name: 'Show more' }).click();
    await expect(rail.locator('.summary-task')).toHaveCount(6);
    await rail.getByRole('button', { name: 'Show less' }).click();
    await expect(rail.locator('.summary-task')).toHaveCount(4);
    await rail.getByRole('button', { name: 'Show more' }).click();
    await rail.getByRole('button', { name: 'Dismiss broken', exact: true }).click();
    await expect(rail.locator('.summary-task').filter({ hasText: 'broken' })).toHaveCount(0);
    await rail.getByRole('button', { name: 'Stop web-1', exact: true }).click();
    await expect(rail.locator('.summary-task').filter({ hasText: 'web-1' })).toHaveCount(0);
    await expect.poll(async () => (await sent(harness, 'previews:stop')).map((a) => a[1])).toEqual(['broken', 'web-1']);

    const task = (n: number, status: string) => ({
      id: `t${n}`,
      type: 'local_bash',
      description: `task number ${n}`,
      status,
      summary: null,
      toolUseId: null,
      subagentType: null,
      workflowName: null,
      parentTaskId: null,
      ambient: false,
      startedAt: Date.now(),
    });
    await pushSession(harness, chatIdNow, {
      tasks: [1, 2, 3, 4, 5, 6].map((n) => task(n, 'running')).concat([task(7, 'completed'), task(8, 'completed')]),
    });
    const tasks = summary(page).locator('.summary-background-tasks');
    await unfold(tasks);
    await expect(tasks.locator('.summary-task')).toHaveCount(4);
    await tasks.getByRole('button', { name: 'Show more' }).click();
    await expect(tasks.locator('.summary-task')).toHaveCount(6);
    await tasks.getByRole('button', { name: 'Show less' }).click();
    await expect(tasks.locator('.summary-task')).toHaveCount(4);
    await tasks.getByRole('button', { name: '2 finished' }).click();
    await expect(page.locator('.side-pane')).toContainText('task number 7');
    await page.getByRole('button', { name: 'Hide tabs' }).click();
    await summaryShown(page);
    await tasks
      .locator('.summary-task')
      .first()
      .getByTitle(/in Background tasks$/)
      .click();
    await expect(page.locator('.side-pane')).toContainText('task number 1');
  });
});

/** The pane takes the summary's place; the header button brings it back. */
async function summaryShown(page: Page) {
  if (!(await summary(page).isVisible())) await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await expect(summary(page)).toBeVisible();
}

/** Six servers in main's place; a stop takes its row out, as main's own list would. */
function servers(h: Harness) {
  return h.app.evaluate(({ ipcMain }) => {
    const g = globalThis as any;
    g.__sent ??= [];
    let list = [1, 2, 3, 4, 5]
      .map((n) => ({ id: `web-${n}`, name: `web-${n}`, port: 3000 + n, live: true, status: 'ready', url: `http://localhost:${3000 + n}/` }))
      .concat([{ id: 'broken', name: 'broken', port: 0, live: false, status: 'failed', url: '' }]);
    ipcMain.removeHandler('previews:list');
    ipcMain.handle('previews:list', () => list);
    ipcMain.removeHandler('previews:stop');
    ipcMain.handle('previews:stop', (_e, chatId, id) => {
      g.__sent.push(['previews:stop', chatId, id]);
      list = list.filter((s) => s.id !== id);
      return true;
    });
  });
}

test.describe('connectors', () => {
  test.use(open);

  test('sign in, reconnect, turn off, show more, manage and retry', async ({ page, harness }) => {
    await connectors(harness);
    await chat(page);
    const rail = summary(page).locator('.summary-connectors');
    await unfold(rail);
    await expect(rail).toContainText('Could not read connector status.');
    await harness.app.evaluate(() => void ((globalThis as any).__mcpUp = true));
    await rail.getByRole('button', { name: 'Retry' }).click();
    const rows = rail.locator('.summary-connector');
    await expect(rows).toHaveCount(3);
    await rail.getByRole('button', { name: 'Show more' }).click();
    await expect(rows).toHaveCount(6);
    await rail.getByRole('button', { name: 'Show less' }).click();
    await expect(rows).toHaveCount(3);
    await rail.getByRole('button', { name: 'Show more' }).click();

    await rail.getByRole('button', { name: 'signin-me, Connect' }).click();
    await expect.poll(() => openedExternal(harness)).toContain('https://example.test/auth');
    await rail.getByRole('button', { name: 'signin-me, Reconnect' }).click();
    await expect.poll(async () => (await sent(harness, 'claude:control')).map((a) => a.join(' '))).toContain('reconnectMcp signin-me');

    await rail.getByRole('button', { name: 'broke, Reconnect' }).click();
    await expect.poll(async () => (await sent(harness, 'claude:control')).map((a) => a.join(' '))).toContain('reconnectMcp broke');

    await rail.getByRole('button', { name: 'shared-signin, Connect' }).click();
    await expect.poll(() => sent(harness, 'gateway:signIn')).toEqual([['k-shared']]);
    await rail.getByRole('button', { name: 'Turn off this server' }).click();
    await expect(rows).toHaveCount(5);
    await expect.poll(() => sent(harness, 'gateway:setEnabled')).toEqual([['k-shared', false]]);

    await rail.getByRole('button', { name: 'Manage connectors' }).click();
    await expect(page.getByRole('heading', { level: 1 }).or(page.locator('.settings')).first()).toBeVisible();
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    await unfold(rail);
    await rail.getByRole('button', { name: /^calm-one, / }).click();
    await expect(page.locator('.side-row', { hasText: 'Back to app' })).toBeVisible();
  });
});

/** The chat's agent reports five servers (every read fails until the spec says it is up) and this Mac runs one for every agent. */
function connectors(h: Harness) {
  return h.app.evaluate(({ ipcMain }) => {
    const g = globalThis as any;
    g.__sent ??= [];
    let on = true;
    const real = (ipcMain as any)._invokeHandlers.get('claude:control');
    ipcMain.removeHandler('claude:control');
    ipcMain.handle('claude:control', (e, key, method, arg) => {
      if (method === 'mcpStatus') {
        if (!g.__mcpUp) throw new Error('not yet');
        return [
          { name: 'calm-one', status: 'connected' },
          { name: 'calm-two', status: 'connected' },
          { name: 'calm-three', status: 'connected' },
          { name: 'signin-me', status: 'needs-auth' },
          { name: 'broke', status: 'failed' },
        ];
      }
      if (method === 'authenticateMcp' || method === 'reconnectMcp') {
        g.__sent.push(['claude:control', method, arg.name]);
        return method === 'authenticateMcp' ? { authUrl: 'https://example.test/auth', callbackExpected: false } : {};
      }
      return real(e, key, method, arg);
    });
    ipcMain.removeHandler('gateway:list');
    ipcMain.handle('gateway:list', () => ({
      ok: true,
      state: 'ok',
      servers: [{ key: 'k-shared', name: 'shared-signin', enabled: on, off: [], status: 'needs_credentials', auth: 'oauth' }],
    }));
    for (const channel of ['gateway:signIn', 'gateway:setEnabled']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_e, ...args) => {
        g.__sent.push([channel, ...args]);
        if (channel === 'gateway:setEnabled') on = false;
        return { ok: true };
      });
    }
  });
}

test.describe('pull requests', () => {
  test.use({
    ...open,
    shellPath: [BIN],
    env: { PATH: withPath([BIN]) },
  });

  test('a closed branch PR opens, an open one attaches, and the chat’s PR list opens and grows', async ({ page, harness }) => {
    test.setTimeout(240_000);
    await addSweepProject(harness, false);
    // the branch has the PR in `prState`, and every other PR the chat names reads back as its own, open
    await harness.app.evaluate(
      ({ ipcMain }, [stateFile, branchUrl]) => {
        const fsMain = process.getBuiltinModule('node:fs');
        const real = (ipcMain as any)._invokeHandlers.get('gh:run');
        ipcMain.removeHandler('gh:run');
        ipcMain.handle('gh:run', (e, cwd, args) => {
          // the branch's own PR is asked for without a link
          if (args[0] === 'pr' && args[1] === 'view' && !args.some((a: string) => a.startsWith('https:'))) {
            const { state } = JSON.parse(fsMain.readFileSync(stateFile, 'utf8'));
            return { ok: true, stdout: JSON.stringify({ number: 7, url: branchUrl, title: 'Fix the parser', state }), stderr: '' };
          }
          const url = args.find((a: string) => /\/pull\/1\d$/.test(a));
          if (args[0] !== 'pr' || args[1] !== 'view' || !url) return real(e, cwd, args);
          // an open PR counts only with its details, as GitHub answers them
          const pr = { url, state: 'OPEN', isDraft: false, title: `Change ${url.slice(-2)}`, mergeable: 'MERGEABLE' };
          return { ok: true, stdout: JSON.stringify({ ...pr, mergeStateStatus: 'CLEAN', statusCheckRollup: [] }) };
        });
      },
      [prState, PR_URL],
    );
    await chat(page);
    const changes = summary(page).locator('[data-rail-section="changes"]');
    await unfold(changes);
    await expect(changes).toContainText('#7 Fix the parser');
    await changes.getByRole('button', { name: /#7 Fix the parser/ }).click();
    await expect.poll(() => openedExternal(harness)).toContain(PR_URL);

    fs.writeFileSync(prState, JSON.stringify({ state: 'OPEN' }));
    await menuItem(page, 'Refresh');
    await changes.getByRole('button', { name: /Existing pull request/ }).click();
    await expect(page.getByText('Pull request attached')).toBeVisible();
    await expect(changes.getByRole('button', { name: /Existing pull request/ })).toHaveCount(0);

    // the fake agent says the message back, and this wording reports every PR listed under it
    const links = [11, 12, 13, 14, 15, 16].map((n) => `- https://github.com/acme/demo/pull/${n}`).join('\n');
    const reports = ['report', 'I opened 6 PRs:', links];
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(reports.join('\n\n'));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const list = summary(page).getByRole('region', { name: 'Pull requests', exact: true });
    // the chat's history is listed once a minute
    await expect(list.getByRole('button', { name: /Show \d+ more/ })).toBeVisible({ timeout: 90_000 });
    const rows = list.locator('button.summary-row');
    await expect(rows).toHaveCount(6);
    await list.getByRole('button', { name: /Show \d+ more/ }).click();
    await expect(rows).toHaveCount(7);
    await list.getByRole('button', { name: /Change 13/ }).click();
    await expect.poll(() => openedExternal(harness)).toContain('https://github.com/acme/demo/pull/13');
  });
});
