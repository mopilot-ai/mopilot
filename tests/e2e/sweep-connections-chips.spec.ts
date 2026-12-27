// The new-chat chips and menus, and the switch, carry, billing, recovery and context controls no other spec pressed: each press is checked where it lands (the composer, the chip, the fake agent's log, the file asked to open).
// e2e-runner: nightly
// e2e-covers: src/components/composer/BranchPicker.tsx src/components/composer/WorkspaceChip.tsx src/components/composer/NextMessageChip.tsx src/components/composer/RoutingChip.tsx src/components/composer/QueuedList.tsx src/components/harnessPicker/SwitchChip.tsx src/components/harnessPicker/RestartChip.tsx src/components/harnessPicker/SwitchSheet.tsx src/components/harnessPicker/billingChip.tsx src/components/context/ContextLists.tsx
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { emptySnapshot, withClaudeBreakdown } from '../../shared/contextSnapshot.mjs';
import { test, expect, sendAppCommand, type Dirs } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { sent, stand } from './fixtures/standIpc';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press('Enter');
}
async function pick(page: Page, harness: string) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: harness }).click();
  await page.locator('.hp-models .menu-item').first().click();
}

/** A repository `acme` saved as a project, with a second worktree on its own branch. */
function acme({ home, userData }: Dirs) {
  const repo = path.join(home, 'work', 'acme');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/example/app.git');
  git('worktree', 'add', '-q', '-b', 'riga-work', path.join(home, 'work', 'riga'));
  fs.writeFileSync(path.join(userData, 'projects.json'), JSON.stringify({ projects: [{ id: 'acme', name: 'acme', path: repo }] }));
}
async function inAcme(page: Page) {
  // the only saved project is the one a new chat starts in
  await expect(page.getByRole('button', { name: 'Change project: acme' })).toBeVisible();
}

test.describe('new-chat chips', () => {
  test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'host.enabled=0' }, seed: { files: acme } });

  test('a found pull request or issue, a Cloud environment and a workspace each go on the new chat and come off again', async ({
    page,
    harness,
  }) => {
    const workspace = fs.realpathSync(path.join(harness.dir, 'home', 'work', 'riga'));
    await stand(harness, {
      'git:worktreeAdopted': [{ path: workspace, name: 'riga', branch: 'riga-work' }],
      'linear:status': { connected: true },
      'cloud:envs': { envs: [{ id: 'env-1', label: 'Cloud app', repo: 'example/app', repositories: ['example/app'], pinned: false }] },
    });
    await inAcme(page);

    // the branch menu's found row, for each kind a search can name
    const chip = page.getByRole('button', { name: /^Branch: / });
    const find = async (typed: string, answer: object, name: string, label: string) => {
      await stand(harness, {
        'git:startSource': { ok: true, title: 'Fix the retry', url: 'https://example.test/x', state: 'OPEN', ...answer },
      });
      await chip.click();
      await page.getByRole('combobox', { name: 'Search branches' }).fill(typed);
      await page.getByRole('option', { name: new RegExp(`^${name} Fix the retry`) }).click();
      await expect(chip).toHaveAttribute('aria-label', `Branch: ${label}`);
    };
    await find('#7', { kind: 'issue', number: 7 }, '#7', '#7 main');
    await expect(chip).toHaveAttribute('title', 'Issue #7: Fix the retry. Your first message carries its text.');
    await find('#9', { number: 9, base: 'main', head: 'feature', fork: false, own: true, checkout: 'feature' }, '#9', '#9 feature');
    await find('ENG-12', { kind: 'linear', key: 'ENG-12', done: false, branch: null }, 'ENG-12', 'ENG-12 feature');
    await find('https://acme.atlassian.net/browse/OPS-3', { kind: 'jira', key: 'OPS-3', done: false }, 'OPS-3', 'OPS-3 feature');

    // Codex Cloud: the chip over the composer and the routing chip each undo it
    const where = page.getByRole('button', { name: 'Work in', exact: true });
    const cloud = async () => {
      await where.click();
      await page.getByRole('menuitem', { name: 'Cloud' }).click();
      await page
        .getByRole('menuitemcheckbox', { name: 'Cloud app' })
        .or(page.getByRole('menuitem', { name: 'Cloud app' }))
        .click();
      await expect(where).toContainText('Cloud app');
    };
    for (const undo of [
      page.locator('.switch-chip-x', { hasText: 'Undo' }),
      page.locator('.routing-chip').getByRole('button', { name: 'Undo' }),
    ]) {
      await cloud();
      await undo.click();
      await expect(where).toContainText('This computer');
      await expect(page.locator('.switch-chip')).toHaveCount(0);
    }

    // a workspace brought over: picked, taken back, picked again, and the chat starts in its folder
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    await page
      .getByRole('menuitemcheckbox', { name: /^riga/ })
      .or(page.getByRole('menuitem', { name: /^riga/ }))
      .click();
    const picked = page.getByRole('button', { name: 'Workspace: riga' });
    await expect(picked).toBeVisible();
    await expect(chip).toHaveCount(0);
    await picked.click();
    await page.getByText('New worktree or this folder').click();
    await expect(chip).toBeVisible();
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    await page
      .getByRole('menuitemcheckbox', { name: /^riga/ })
      .or(page.getByRole('menuitem', { name: /^riga/ }))
      .click();
    await send(page, 'work here');
    const started = () =>
      harness
        .codexLog()
        .filter((e) => e.method === 'thread/start')
        .map((e) => e.params.cwd);
    await expect.poll(started).toContain(workspace);
    expect(await sent(harness, 'git:startSource')).not.toEqual([]);
  });
});

test.describe('a temporary chat on a harness that keeps chats on disk', () => {
  test.use({ harnesses: 'claude', acp: { kimi: {} }, seed: { uiState: { prefs: { defaultHarness: 'acp:kimi' } } } });

  test('the routing chip says who answers instead, and Undo makes it an ordinary chat', async ({ page, harness }) => {
    await expect(home(page)).toBeVisible();
    await sendAppCommand(harness, 'new-temp-chat');
    const note = page.locator('.routing-chip');
    await expect(note).toContainText("can't keep chats off disk");
    await note.getByRole('button', { name: 'Undo' }).click();
    await expect(note).toHaveCount(0);
  });
});

test.describe('restart and carry chips', () => {
  test.use({
    harnesses: 'both',
    env: { MOPILOT_FLAGS: 'chat.switchKeepsAccess=0' },
    acp: { opencode: { loadSession: true } },
    seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } },
  });

  test('Undo on a restart keeps the session, and dropping a carried summary sends the message alone', async ({ page, harness }) => {
    const prompts = () =>
      harness
        .acpLog('opencode')
        .filter((l) => l.kind === 'in' && l.msg.method === 'session/prompt' && !JSON.stringify(l).includes('mopilot-acp-probe-'))
        .map((l) => JSON.stringify(l.msg.params));
    const said = (text: string) => prompts().find((p) => p.includes(text));
    const idle = () => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    for (const text of ['first turn', 'second turn']) {
      await send(page, text);
      await expect.poll(() => !!said(text)).toBe(true);
      await idle();
    }
    const chip = page.locator('.switch-chip');
    await page.getByRole('button', { name: 'Edit message', exact: true }).click();
    await expect(chip).toContainText('Restarts from here');
    await chip.getByRole('button', { name: 'Cancel restart' }).click();
    await expect(chip).toHaveCount(0);
    await send(page, 'after the undo');
    await expect.poll(() => !!said('after the undo')).toBe(true);
    expect(said('after the undo')).not.toContain('sage-handoff');
    await idle();

    await page
      .locator('[data-turn-id]')
      .filter({ hasText: 'second turn' })
      .getByRole('button', { name: 'Fork chat from here' })
      .click({ force: true });
    await expect(chip).toContainText('Your first message carries a summary of');
    await chip.getByRole('button', { name: "Don't carry the summary" }).click();
    await expect(chip).toHaveCount(0);
    await send(page, 'branched alone');
    await expect.poll(() => !!said('branched alone')).toBe(true);
    expect(said('branched alone')).not.toContain('sage-handoff');
  });
});

test.describe('queued messages', () => {
  test.use({ harnesses: 'both', seed: { uiState: { prefs: { followUp: 'queue', sendWith: 'enter' } } } });
  test.afterEach(({ harness }) => fs.writeFileSync(path.join(harness.dir, 'fake-codex.jsonl.release'), ''));

  test('the switch sheet’s queued choices and ways, and an unconfirmed first send recovered as a draft', async ({ page, harness }) => {
    await send(page, 'hello');
    await expect(transcript(page).getByText('fake-codex: hello', { exact: true })).toBeVisible();
    await send(page, 'SLOW work');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    const rows = page.getByRole('list', { name: 'Queued messages' }).getByRole('listitem');
    await send(page, 'alpha waits');
    await expect(rows).toHaveCount(1);

    const sheet = page.locator('.switch-sheet');
    const chip = page.locator('.switch-chip');
    await pick(page, 'Claude Code');
    await expect(sheet).toContainText('1 queued message');
    await expect(sheet.getByRole('radio', { name: 'Send after switching' })).toBeChecked();
    await sheet.getByRole('radio', { name: 'Leave them here' }).check();
    await sheet.getByRole('button', { name: 'More options' }).click();
    for (const [way, line] of [
      ['Workspace only', 'Only your workspace is sent.'],
      ['Summary', 'A summary and your workspace are sent.'],
    ]) {
      await sheet.locator('.ss-opt', { hasText: way }).click();
      await expect(sheet.locator('.ss-opt.on')).toContainText(way);
      await expect(sheet).toContainText(line);
    }
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(chip).toHaveCount(0);
    await expect(rows).toHaveCount(1);
    await pick(page, 'Claude Code');
    await sheet.getByRole('radio', { name: 'Leave them here' }).check();
    await sheet.getByRole('button', { name: 'Switch', exact: true }).click();
    // left here: out of the queue and back in the composer
    await expect(rows).toHaveCount(0);
    await expect(composer(page)).toContainText('alpha waits');
    await expect(chip).toContainText('continues on Claude Code');
    await chip.getByRole('button', { name: 'Cancel switch' }).click();
    await composer(page).fill('');

    // a side chat whose first send a machine never confirmed (main's patch, sent as main sends it)
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: 'New side chat' }).click();
    const panes = page.locator('[data-composer-chat]:not([data-composer-main="true"])');
    const side = panes.getByRole('textbox', { name: 'Message', exact: true });
    await side.fill('SLOW side work');
    await side.press('Enter');
    await expect(panes.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await side.fill('recover me');
    await side.press('Enter');
    await expect(rows).toHaveCount(1);
    const chatId = (await panes.getAttribute('data-composer-chat'))!;
    const snapshot = await page.evaluate((id) => (window as any).native.session.snapshot(id), chatId);
    await harness.app.evaluate(
      ({ BrowserWindow }, patch) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('session:patch', patch)),
      {
        chatId,
        rev: snapshot.rev + 1,
        patch: { queue: snapshot.queue.map((q: object) => ({ ...q, pendingStart: true })) },
      },
    );
    await expect(rows).toContainText('Delivery unconfirmed');
    await rows.getByRole('button', { name: 'Queued message actions' }).click();
    await page.getByRole('menuitem', { name: 'Recover as draft' }).click();
    // the text comes back in a side chat of its own, opened beside the unconfirmed one
    await expect(panes).toHaveCount(2);
    await expect(page.locator(`[data-composer-chat="${chatId}"]`)).toHaveCount(1);
    await expect(panes.getByRole('textbox', { name: 'Message', exact: true }).filter({ hasText: 'recover me' })).toBeVisible();
  });
});

test.describe('a switch that asks about access and several agents', () => {
  test.use({ harnesses: 'both', seed: { uiState: { prefs: { permission: 'full-access' } } } });

  test('the sheet’s access choice and Keep multiple agents on reach the next turn', async ({ page, harness }) => {
    await expect(home(page)).toBeVisible();
    await pick(page, 'Claude Code');
    await send(page, 'begin on claude');
    await expect(transcript(page).getByText('fake-claude: begin on claude', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    // several agents on Claude Code: Ultracode, from the / menu once the session reported its settings
    const asked = (subtype: string) => harness.claudeLog().filter((e) => e.kind === 'in' && e.msg.request?.subtype === subtype);
    await expect.poll(() => asked('get_settings').length).toBeGreaterThan(0);
    await composer(page).fill('/');
    await page.locator('.slash-panel').getByText('Ultracode', { exact: true }).click();
    await expect.poll(() => JSON.stringify(asked('apply_flag_settings'))).toContain('"ultracode":true');

    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Codex' }).click();
    await page.locator('.hp-models .menu-item', { hasText: 'Fake Model Two' }).click();
    const sheet = page.locator('.switch-sheet');
    // a wider reach is never carried unasked: staying is what stands until a level is picked
    await expect(sheet.getByRole('radio', { name: 'Stay on Claude Code' })).toBeChecked();
    await sheet.getByRole('radio', { name: 'Switch, and let it run safe actions on its own' }).check();
    const agents = sheet.getByRole('checkbox', { name: 'Keep multiple agents on' });
    await expect(agents).not.toBeChecked();
    await agents.check();
    await sheet.getByRole('button', { name: 'Switch', exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await send(page, 'now on codex');
    const turn = () => harness.codexLog().find((e) => e.method === 'turn/start' && JSON.stringify(e.params.input).includes('now on codex'));
    await expect.poll(() => turn()?.params.effort).toBe('ultra');
    expect(turn()!.params.sandboxPolicy?.type).not.toBe('dangerFullAccess');
    expect(turn()!.params.approvalPolicy).not.toBe('never');
  });
});

test.describe('billed per token', () => {
  const SESSION = '5e3d9a8c-1b2f-4c6d-9e7a-0f1e2d3c4b5a';
  test.use({
    harnesses: 'claude',
    // the Pay with row saved on API key: each turn is billed per token
    seed: {
      files: ({ userData }) => {
        fs.writeFileSync(path.join(userData, 'claude-api-key'), 'sk-ant-not-a-key\n', { mode: 0o600 });
        fs.writeFileSync(path.join(userData, 'claude-auth-mode'), 'apiKey');
      },
      claudeSessions: [{ id: SESSION, cwd: 'old-project', title: 'Billing and context', turns: ['an old message'] }],
    },
  });

  test('the Context dialog opens its groups and a memory file; the API chip opens Accounts & billing', async ({ page, harness }) => {
    const memory = path.join(harness.dir, 'home', 'CLAUDE.md');
    await harness.app.evaluate(({ ipcMain, shell }) => {
      const state = { owner: '', snapshot: null as unknown, opened: [] as string[] };
      (globalThis as any).__ctx = state;
      shell.openPath = async (p) => (state.opened.push(p), '');
      for (const channel of ['context:get', 'context:refresh']) {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (_e, owner) => ((state.owner = owner), state.snapshot));
      }
    });
    await page.getByRole('complementary').getByText('Billing and context', { exact: true }).first().click();
    await expect(transcript(page).getByText('fake-claude: an old message', { exact: true })).toBeVisible();
    await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__ctx.owner as string)).not.toBe('');
    const owner = await harness.app.evaluate(() => (globalThis as any).__ctx.owner as string);
    const snapshot = withClaudeBreakdown(
      emptySnapshot(owner, Date.now()),
      {
        totalTokens: 60000,
        maxTokens: 200000,
        categories: [
          { name: 'Memory files', tokens: 20000, kind: 'used' },
          { name: 'Messages', tokens: 40000, kind: 'used' },
        ],
        memoryFiles: [{ path: memory, tokens: 20000 }],
      },
      Date.now(),
    );
    await harness.app.evaluate(
      ({ BrowserWindow }, value) => {
        (globalThis as any).__ctx.snapshot = value.snapshot;
        BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('context:snapshot', value));
      },
      { chatId: owner, snapshot },
    );
    const ring = page.locator('.context-ring');
    await expect(ring).toHaveAttribute('aria-label', /30% used/);
    await ring.click();
    await page.locator('.ctx-popover').getByRole('button', { name: 'View context', exact: true }).click();
    const dialog = page.locator('.dialog', { has: page.getByText('Context', { exact: true }) });
    const file = dialog.getByRole('button', { name: 'CLAUDE.md' });
    await expect(file).toBeHidden();
    // each disclosure on the way down to the file: the group, then its named part
    await dialog.locator('summary.ctx-cat', { hasText: 'Memory' }).click();
    await dialog.locator('.ctx-part summary', { hasText: 'Memory files' }).click();
    await expect(file).toBeVisible();
    await file.click();
    await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__ctx.opened as string[])).toEqual([memory]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(dialog).toHaveCount(0);

    await page.locator('.api-chip', { hasText: 'API' }).click();
    await expect(page.getByRole('heading', { name: 'Accounts & billing' })).toBeVisible();
  });
});
