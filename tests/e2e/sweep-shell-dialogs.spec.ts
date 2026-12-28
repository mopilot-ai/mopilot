// Bug bash: the shell's dialogs (bug report, script approval, archive family, quit, design sign-in, terminal close), Retry Duplicate and the new-chat link, pressed in the real app.
// e2e-covers: src/components/dialogs/BugReportDialog.tsx src/components/dialogs/ScriptApprovalDialog.tsx src/components/dialogs/ArchiveFamilyDialog.tsx src/components/dialogs/QuitDialog.tsx src/components/dialogs/DesignLoginDialog.tsx electron/app/terminalGuard.cjs electron/capabilities/browser/paneNavigation.cjs src/components/titleBar/PaneTabMenu.tsx electron/platform/quickActionLinks.cjs
// e2e-runner: nightly
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand, FAKE_CLAUDE, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { expectGoalRunning } from './fixtures/goal';
import { nodeCommand } from './fixtures/nodeCommand';
import { chat } from './fixtures/panelSweep';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { archiveSidebarChat, chooseSidebarChatAction } from './fixtures/sidebar';

test.skip(process.platform === 'win32', 'the scripts and shells here are POSIX');

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function openSettings(page: Page, section: string) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, section);
}

const serve = async (handler: http.RequestListener) => {
  const server = http.createServer(handler);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

test.describe('a tab that could not be duplicated', () => {
  test.use({ harnesses: 'codex' });

  test('the notice closes, and Retry Duplicate duplicates the tab', async ({ page, harness }) => {
    const { server, base } = await serve((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(`<title>Page ${req.url}</title><h1>page ${req.url}</h1>`);
    });
    try {
      await chat(page);
      await sendAppCommand(harness, 'open-browser-tab', `${base}/one`);
      const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
      await expect(address).toBeVisible();
      const tabs = page.locator('.tb-tabs .tb-tab:not(.chat-tab)');
      await expect(tabs.first()).toContainText('Page /one');
      // main's real capture runs; only the page's own history reads as empty while the flag is up, which main refuses
      await harness.app.evaluate(({ webContents }, url) => {
        const g = globalThis as any;
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)!;
        const history = wc.navigationHistory;
        const real = history.getAllEntries.bind(history);
        g.__noHistory = true;
        history.getAllEntries = () => (g.__noHistory ? [] : real());
      }, `${base}/one`);
      const duplicate = async () => {
        await tabs.first().click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
      };
      const notice = page.getByRole('alert').filter({ hasText: 'Could not duplicate this tab' });

      await duplicate();
      await expect(notice).toBeVisible();
      await expect(tabs).toHaveCount(1);
      await notice.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(notice).toHaveCount(0);
      await expect(tabs).toHaveCount(1);

      await duplicate();
      await expect(notice).toBeVisible();
      await harness.app.evaluate(() => void ((globalThis as any).__noHistory = false));
      await notice.getByRole('button', { name: 'Retry Duplicate', exact: true }).click();
      await expect(tabs).toHaveCount(2);
      await expect(notice).toHaveCount(0);
      await expect(tabs.nth(1)).toContainText('Page /one');
      // two pages are on the address now: the tab and its copy
      await expect
        .poll(() =>
          harness.app.evaluate(
            ({ webContents }, url) => webContents.getAllWebContents().filter((w) => w.getURL() === url).length,
            `${base}/one`,
          ),
        )
        .toBe(2);
    } finally {
      server.close();
    }
  });
});

/** The MoPilot web app of this test: what /api/bug was sent, and what it answers next. */
const intake = { status: 500, reports: [] as any[] };

test.describe('bug report dialog, sent by main to a web app on this computer', () => {
  test.use({
    harnesses: 'claude',
    env: async ({}, use) => {
      const { server, base } = await serve((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          if (req.url !== '/api/bug') return void res.writeHead(404).end();
          intake.reports.push(JSON.parse(zlib.gunzipSync(Buffer.concat(chunks)).toString()));
          res.writeHead(intake.status, { 'content-type': 'application/json' });
          res.end(intake.status === 200 ? JSON.stringify({ id: 'report-1', shortId: 'AB12' }) : '{}');
        });
      });
      await use({ MOPILOT_API: base });
      server.close();
    },
  });

  test('Cancel, the X and Escape close it; Send, Save to file, Retry, Copy ID and Done do what they say', async ({ page, harness }) => {
    intake.status = 500;
    intake.reports.length = 0;
    const saved = path.join(harness.dir, 'report.md');
    await harness.app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as any;
    }, saved);
    await expect(composer(page)).toBeVisible();
    const dialog = page.getByRole('dialog', { name: 'Report a bug' });
    const open = async () => {
      await sidebar(page).getByRole('button', { name: 'Report a bug', exact: true }).click();
      await expect(dialog).toBeVisible();
    };
    for (const close of [
      () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
      () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
      () => page.keyboard.press('Escape'),
    ]) {
      await open();
      await close();
      await expect(dialog).toHaveCount(0);
    }
    expect(intake.reports).toEqual([]);

    await open();
    await dialog.getByRole('button', { name: 'Other', exact: true }).click();
    await dialog.getByPlaceholder('What happened?').fill('the sweep broke it');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog).toContainText("Couldn't send to MoPilot: MoPilot couldn't take the report (HTTP 500)");
    await dialog.getByRole('button', { name: 'Save report to file' }).click();
    await expect.poll(() => (fs.existsSync(saved) ? fs.readFileSync(saved, 'utf8') : '')).toContain('the sweep broke it');
    intake.status = 200;
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(dialog).toContainText('Report AB12 sent to MoPilot');
    expect(intake.reports).toHaveLength(2);
    expect(JSON.stringify(intake.reports[1])).toContain('the sweep broke it');
    await dialog.getByRole('button', { name: 'Copy ID' }).click();
    await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('AB12');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('a worktree script waiting for approval', () => {
  test.use({ harnesses: 'codex' });

  test('Escape refuses it; Settings’ Review offers Cancel, Escape and Always allow', async ({ page, harness }) => {
    await expect(composer(page)).toBeVisible();
    const repo = path.join(harness.dir, 'home', 'work', 'demo');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'orca.yaml'), 'scripts:\n  setup: |\n    echo ready > setup-ran.txt\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'init');
    await harness.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
    }, repo);
    await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
    await expect(sidebar(page).locator('.project-row', { hasText: 'demo' })).toBeVisible();

    const ask = page.getByRole('alertdialog');
    await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
    await composer(page).fill('first');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(ask).toContainText('Run setup script from demo?');
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole('main').getByText('fake-codex: first', { exact: true })).toBeVisible();
    const worktrees = path.join(harness.dir, 'home', '.mopilot', 'worktrees');
    const ran = () => fs.readdirSync(worktrees).some((id) => fs.existsSync(path.join(worktrees, id, 'demo', 'setup-ran.txt')));
    expect(ran()).toBe(false);

    await openSettings(page, 'git');
    await page
      .getByRole('tab', { name: 'Environments' })
      .or(page.getByRole('button', { name: 'Environments', exact: true }))
      .first()
      .click();
    await page.locator('.settings-row', { hasText: 'demo' }).first().click();
    const waiting = page.getByText('Waiting for your approval');
    const review = page.getByRole('button', { name: 'Review', exact: true });
    for (const close of [() => ask.getByRole('button', { name: 'Cancel', exact: true }).click(), () => page.keyboard.press('Escape')]) {
      await review.click();
      await expect(ask).toContainText('Allow setup script from demo?');
      await close();
      await expect(ask).toHaveCount(0);
      await expect(waiting).toBeVisible();
    }
    await review.click();
    await ask.getByRole('button', { name: 'Always allow' }).click();
    await expect(ask).toHaveCount(0);
    await expect(waiting).toHaveCount(0);
    await expect(review).toHaveCount(0);
  });
});

const PARENT = '019c0000-0000-7000-8000-00000000a001';
const CHILDREN = ['019c0000-0000-7000-8000-00000000a002', '019c0000-0000-7000-8000-00000000a003'];

test.describe('archiving a chat with its subtasks', () => {
  test.use({
    harnesses: 'codex',
    seed: {
      codexThreads: [PARENT, ...CHILDREN].map((id, i) => ({ id, name: `Family chat ${i}`, turns: [`family message ${i}`] })),
      userData: {
        'orchestration.json': {
          schemaVersion: 1,
          children: Object.fromEntries(
            CHILDREN.map((id, i) => [
              id,
              {
                parentId: PARENT,
                name: `worker-${i}`,
                title: 'Worker',
                harness: 'codex',
                useWorktree: false,
                cwd: '',
                createdAt: i + 1,
                driven: [],
                lastReport: null,
              },
            ]),
          ),
          parents: {},
          deliveries: {},
          proposals: {},
          queue: [],
          plans: {},
          wrapUps: {},
          dependants: {},
        },
      },
    },
  });

  test('Escape and Cancel keep all of them; Archive all archives all of them', async ({ page, harness }) => {
    const row = (id: string) => sidebar(page).locator(`[data-sidebar-chat="${id}"]`).first();
    const dialog = page.getByRole('alertdialog', { name: 'Archive session?' });
    const archived = () => harness.codexLog().filter((e) => e.method === 'thread/archive');
    const ask = async () => {
      await row(PARENT).hover();
      await archiveSidebarChat(page, row(PARENT));
      await expect(dialog).toContainText('2 nested sessions');
    };
    await expect(row(PARENT)).toBeVisible();
    // main archives a quiet family without asking: a pinned subtask is one the person may want kept
    await row(CHILDREN[0]).hover();
    await chooseSidebarChatAction(page, row(CHILDREN[0]), 'Pin');
    for (const close of [() => page.keyboard.press('Escape'), () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click()]) {
      await ask();
      await close();
      await expect(dialog).toHaveCount(0);
      await expect(row(PARENT)).toBeVisible();
    }
    expect(archived()).toEqual([]);
    await ask();
    await dialog.getByRole('button', { name: 'Archive all 3 sessions' }).click();
    await expect(dialog).toHaveCount(0);
    for (const id of [PARENT, ...CHILDREN]) await expect(sidebar(page).locator(`[data-sidebar-chat="${id}"]`)).toHaveCount(0);
    await expect
      .poll(() =>
        archived()
          .map((e) => e.params.threadId)
          .sort(),
      )
      .toEqual([PARENT, ...CHILDREN]);
  });
});

test.describe('quit with work running', () => {
  test.use({ harnesses: 'codex', seed: { uiState: { prefs: { confirmClose: 'shortcut' } } } });

  test('Escape on the quit dialog keeps the app and the goal', async ({ page, harness }) => {
    await composer(page).fill('/goal make it SLOW');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expectGoalRunning(page);
    const dialog = page.getByRole('alertdialog', { name: 'Quit MoPilot?' });
    await harness.app.evaluate(({ app }) => app.quit());
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expectGoalRunning(page);
    // main heard the answer: the next quit asks again
    await harness.app.evaluate(({ app }) => app.quit());
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    // a running goal would hold the teardown's quit too
    const closed = harness.app.waitForEvent('close');
    await harness.app.evaluate(({ app }) => void setImmediate(() => app.quit()));
    await dialog.getByRole('button', { name: 'Quit', exact: true }).click();
    await closed;
  });

  // the question is the system's own box, which nothing can press: its answer is given by number, and its buttons are read
  for (const how of ['quit', 'window close'] as const) {
    test(`a terminal's command: ${how} asks, Cancel keeps it, Close ends it`, async ({ page, harness }) => {
      await expect(composer(page)).toBeVisible();
      await sendAppCommand(harness, 'open-terminal');
      const panel = page.locator('.bottom-panel');
      await panel.locator('.xterm').first().click();
      const running = path.join(harness.dir, 'running');
      await page.keyboard.type(`sh -c 'echo $$ > ${running}; exec sleep 600'`);
      await page.keyboard.press('Enter');
      await expect.poll(() => (fs.existsSync(running) ? fs.readFileSync(running, 'utf8').trim() : '')).not.toBe('');
      const pid = Number(fs.readFileSync(running, 'utf8'));
      const log = path.join(harness.dir, 'asked.jsonl');
      await harness.app.evaluate(({ dialog }, file) => {
        const fsMain = (process as any).mainModule.require('node:fs');
        let asked = 0;
        dialog.showMessageBoxSync = ((...args: any[]) => {
          const { message, buttons, cancelId } = args.at(-1);
          fsMain.appendFileSync(file, `${JSON.stringify({ message, buttons, cancelId })}\n`);
          // the first time Cancel, then Close
          return asked++ ? buttons.indexOf('Close') : cancelId;
        }) as typeof dialog.showMessageBoxSync;
      }, log);
      const asked = () =>
        (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      const press = () =>
        harness.app.evaluate(({ app, BrowserWindow }, how) => {
          if (how === 'quit') return void setImmediate(() => app.quit());
          for (const w of BrowserWindow.getAllWindows()) if (w.isVisible()) setImmediate(() => w.close());
        }, how);
      const question = {
        message: 'A command is still running in this terminal. Close it anyway?',
        buttons: ['Close', 'Cancel'],
        cancelId: 1,
      };

      await press();
      await expect.poll(asked).toEqual([question]);
      await expect(panel).toBeVisible();
      expect(alive(pid)).toBe(true);

      const closed = harness.app.waitForEvent('close');
      await press();
      // on macOS a closed window leaves the app running; elsewhere the last window closing quits it
      if (how === 'quit' || process.platform !== 'darwin') await closed;
      await expect.poll(() => alive(pid)).toBe(false);
      // asked once for each try, not again by the quit that follows a closed window
      expect(asked()).toEqual([question, question]);
    });
  }
});

/** The fake Claude CLI, plus `design-login --json` as the CLI's host protocol has it; `good-code` signs in. */
function designCli() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-design-'));
  const script = path.join(dir, 'claude.mjs');
  fs.writeFileSync(
    script,
    `import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv[2] === 'design-login') {
  fs.appendFileSync(${JSON.stringify(path.join(dir, 'runs'))}, process.pid + '\\n');
  const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
  say({ event: 'pages', url: 'https://claude.ai/design-auto', manual_url: 'https://claude.ai/design-code', manual_first: false });
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const { code } = JSON.parse(line);
    say({ event: 'done', ok: code === 'good-code', ...(code === 'good-code' ? {} : { message: 'That code was refused.' }) });
  }).on('close', () => process.exit(0));
} else {
  await import(${JSON.stringify(FAKE_CLAUDE)});
}
`,
  );
  nodeCommand(path.join(dir, 'bin'), 'claude', script);
  const runs = path.join(dir, 'runs');
  const pids = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  return { bin: path.join(dir, 'bin'), pids };
}
const design = designCli();

test.describe('Claude Design sign-in dialog, on a CLI that runs the sign-in', () => {
  test.use({ harnesses: 'claude', claudeOnShellPath: true, shellPath: [design.bin] });

  test('open the pages, submit a code, try again; Cancel, Close, the X and Escape stop the run', async ({ page, harness }) => {
    const opened = await captureExternal(harness);
    await chat(page);
    const dialog = page.getByRole('dialog', { name: 'Sign in to Claude Design' });
    const open = async () => {
      const before = design.pids().length;
      await composer(page).fill('/design-login');
      await composer(page).press('Enter');
      await expect(dialog).toContainText('Finish signing in to claude.ai');
      await expect.poll(() => design.pids().length).toBe(before + 1);
      return design.pids().at(-1)!;
    };
    for (const close of [
      () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
      () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
      () => page.keyboard.press('Escape'),
    ]) {
      const pid = await open();
      await close();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => alive(pid)).toBe(false);
    }

    await open();
    // main opened the page itself; the two buttons open it again and the one that shows a code
    await expect.poll(async () => (await opened()).at(-1)).toBe('https://claude.ai/design-auto');
    const count = (await opened()).length;
    await dialog.getByRole('button', { name: 'Open the sign-in page again' }).click();
    await expect.poll(async () => (await opened()).slice(count)).toEqual(['https://claude.ai/design-auto']);
    await dialog.getByRole('button', { name: 'Sign in with a code instead' }).click();
    await expect.poll(async () => (await opened()).slice(count + 1)).toEqual(['https://claude.ai/design-code']);
    const code = dialog.getByRole('textbox', { name: 'Code from the sign-in page' });
    await code.fill('bad-code');
    await dialog.getByRole('button', { name: 'Submit code' }).click();
    await expect(dialog).toContainText('That code was refused.');
    // the footer's Close, which a failed run offers beside Try again
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dialog).toHaveCount(0);

    await open();
    await code.fill('bad-code');
    await dialog.getByRole('button', { name: 'Submit code' }).click();
    await expect(dialog).toContainText('That code was refused.');
    const runs = design.pids().length;
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(dialog).toContainText('Finish signing in to claude.ai');
    await expect.poll(() => design.pids().length).toBe(runs + 1);
    await code.fill('good-code');
    await dialog.getByRole('button', { name: 'Submit code' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Claude Design is authorized for this account')).toBeVisible();
  });
});

test.describe('a new-chat link, with Quick Actions turned on in Settings', () => {
  test.use({ harnesses: 'codex', mainRequire: [path.resolve('tests/e2e/fixtures/sweep-shell-quick-actions.cjs')] });

  const open = (harness: Harness, url: string) =>
    harness.app.evaluate(({ app }, u) => void app.emit('open-url', { preventDefault() {} }, u), url);
  const link = (text: string) => `mopilot://chat/new?q=${encodeURIComponent(text)}`;

  test('the link is ignored while off, drafts its text unsent once on, and is ignored again once off', async ({ page, harness }) => {
    await expect(composer(page)).toBeVisible();
    await open(harness, link('before the switch'));
    await openSettings(page, 'general');
    const quick = page.getByRole('switch', { name: 'Quick Actions', exact: true });
    await expect(quick).not.toBeChecked();
    await quick.click();
    await expect(quick).toBeChecked();
    // the link leaves Settings for the new chat by itself
    await open(harness, link('drafted by a link'));
    await expect(composer(page)).toHaveText('drafted by a link');
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    expect(harness.codexLog().filter((e) => e.method === 'turn/start')).toEqual([]);

    await openSettings(page, 'general');
    await quick.click();
    await expect(quick).not.toBeChecked();
    await open(harness, link('after the switch'));
    // a Connections link needs no switch: once it shows, the link before it has been handled
    await open(harness, 'mopilot://settings/connections');
    await expect(page.getByRole('main').getByRole('heading', { name: 'Connections' })).toBeVisible();
    await page.getByText('Back to app').click();
    await expect(composer(page)).toHaveText('drafted by a link');
  });
});
