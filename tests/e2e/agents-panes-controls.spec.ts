// The side panes' less travelled controls (review comments, files and their language server, plan, outputs, artifact, canvas):
// each is pressed and what the person sees change is asserted.
// e2e-runner: nightly
// e2e-covers: src/components/panels/useReviewThreads.tsx src/components/panels/ReviewThreadNote.tsx src/components/diff/DiffView.tsx
// e2e-covers: src/components/panels/files/FileTree.tsx src/components/panels/files/FileServerStatus.tsx src/components/panels/PlanPanel.tsx
// e2e-covers: src/components/panels/OutputsPanel.tsx src/components/panels/ArtifactPanel.tsx src/components/panels/FileCanvasPreview.tsx
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { addSweepProject, chat, git } from './fixtures/panelSweep';

const PR = 'https://github.com/acme/demo/pull/7';
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const clipboard = (h: Harness) => h.app.evaluate(({ clipboard }) => clipboard.readText());
const sessionPanel = async (page: Page, action: string) => {
  await page.locator('.summary-panel').getByRole('button', { name: 'Session actions' }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
};
/** What left the app or opened in a browser tab for a link. */
const linkWent = async (h: Harness) => {
  const pages = await h.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()));
  return [...(await openedExternal(h)), ...pages].join('\n');
};

test.describe('pull request review comments', () => {
  test.use({ harnesses: 'claude', seed: { uiState: { summaryOpen: true } } });

  test('retry, resolved, open on GitHub, next, answer and more on GitHub', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await captureExternal(harness);
    const { repo } = await addSweepProject(harness, false);
    git(repo, 'switch', '-q', '-c', 'review');
    fs.writeFileSync(path.join(repo, 'src', 'main.ts'), 'export const a = 10;\nexport const b = 20;\n');
    git(repo, 'commit', '-qam', 'Edit');
    const input = { head: git(repo, 'rev-parse', 'HEAD'), patch: git(repo, 'diff', 'main'), url: PR };
    await harness.app.evaluate(({ ipcMain }, input) => {
      const g = globalThis as any;
      g.__reviewFails = true;
      const thread = (id: string, line: number, isResolved: boolean, body: string) => ({
        id,
        path: 'src/main.ts',
        line,
        diffSide: 'RIGHT',
        isResolved,
        isOutdated: false,
        comments: {
          pageInfo: { hasNextPage: false },
          nodes: [{ id: `c-${id}`, author: { login: 'reviewer' }, body, url: `${input.url}#${id}` }],
        },
      });
      ipcMain.removeHandler('gh:run');
      ipcMain.handle('gh:run', (_event, _cwd, args: string[]) => {
        const ok = (stdout: string) => ({ ok: true, code: 0, stderr: '', stdout });
        if (args[0] === 'pr' && args[1] === 'diff') return ok(input.patch);
        if (args[0] === 'pr' && args[1] === 'view')
          return ok(JSON.stringify({ url: input.url, number: 7, title: 'Review change', state: 'OPEN', headRefOid: input.head }));
        if (args[1] !== 'graphql') return ok('{}');
        if (g.__reviewFails) return { ok: false, code: 1, stderr: 'Network unavailable', stdout: '' };
        const reviewThreads = {
          pageInfo: { hasNextPage: true },
          nodes: [thread('done', 1, true, 'Settled already'), thread('open', 2, false, 'Please check this line')],
        };
        return ok(JSON.stringify({ data: { repository: { pullRequest: { headRefOid: input.head, reviewThreads } } } }));
      });
    }, input);
    await chat(page, 'review this change');
    await page
      .locator('.summary-panel')
      .getByRole('button', { name: /Branch changes/ })
      .click();
    const pane = page.locator('.changes-pane');
    await expect(pane.getByRole('alert')).toContainText('Couldn’t read the pull request’s review comments');
    await harness.app.evaluate(() => void ((globalThis as any).__reviewFails = false));
    await pane.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
    const settled = pane.locator('[data-thread="done"]');
    const open = pane.locator('[data-thread="open"]');
    await expect(open).toContainText('Please check this line');

    const toggle = settled.getByRole('button', { name: 'Resolved' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(settled.locator('.cp-review-comment')).toContainText('Settled already');
    await toggle.click();
    await expect(settled.locator('.cp-review-comment')).toHaveCount(0);

    await pane.getByRole('button', { name: 'Next unresolved comment' }).click();
    await expect(open).toHaveClass(/focused/);
    await expect(open).toBeInViewport();

    const changes = page
      .locator('.tb-tab-list')
      .getByText(/Changes|Diff|Review/)
      .first();
    await open.getByRole('button', { name: 'Open on GitHub' }).click();
    await expect.poll(() => linkWent(harness)).toContain('pull/7#open');
    await changes.click();
    await pane.getByRole('button', { name: 'More comments on GitHub' }).click();
    await expect.poll(() => linkWent(harness)).toMatch(/pull\/7$/m);
    await changes.click();
    await pane.getByRole('button', { name: 'Answer 1 review comment' }).click();
    await expect(page.getByRole('main')).toContainText(/review comment/i);
  });
});

test.describe('a diff card outside the Changes pane', () => {
  test.use({ harnesses: 'codex' });

  test("its Copy diff puts that file's diff on the clipboard", async ({ page, harness }) => {
    await composer(page).fill('EDITFILE copy this');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const card = page.locator('.approval-card');
    await card.getByRole('button', { name: 'Copy diff' }).first().click();
    await expect.poll(() => clipboard(harness)).toContain('hello');
  });
});

test.describe('files', () => {
  test.use({ harnesses: 'claude' });

  test('a failed search and folder read are retried; the language server starts, is installed and restarts', async ({ page, harness }) => {
    test.setTimeout(150_000);
    const { repo } = await addSweepProject(harness, false);
    fs.writeFileSync(path.join(repo, 'src', 'server.ts'), 'export const s = 1;\n');
    // main's searches, folder reads and server starts answer what the test says
    await harness.app.evaluate(({ ipcMain }) => {
      const g = globalThis as any;
      g.__fail = { search: true, dir: '' };
      g.__lsp = { opened: 0, answer: { ok: false, reason: 'missing', server: { name: 'fake-ls', install: 'npm i -g fake-ls' } } };
      const handlers = (ipcMain as any)._invokeHandlers;
      for (const [channel, failing] of [
        ['platform:search:files', () => g.__fail.search],
        ['fs:readDir', (p: string) => !!g.__fail.dir && p.endsWith(g.__fail.dir)],
      ] as const) {
        const real = handlers.get(channel);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (e, ...args) => {
          if ((failing as (p: string) => boolean)(args[0] as string)) throw new Error('disk unavailable');
          return real(e, ...args);
        });
      }
      ipcMain.removeHandler('lsp:open');
      ipcMain.handle('lsp:open', () => (g.__lsp.opened++, g.__lsp.answer));
    });
    const opened = () => harness.app.evaluate(() => (globalThis as any).__lsp.opened as number);
    await chat(page);
    await sendAppCommand(harness, 'toggle-files');
    const ws = page.locator('.files-workspace');
    const filter = ws.getByRole('textbox', { name: 'Filter files' });

    await filter.fill('server');
    const retry = ws.getByRole('button', { name: 'Retry file search' });
    await expect(retry).toBeVisible();
    await harness.app.evaluate(() => void ((globalThis as any).__fail.search = false));
    await retry.click();
    await expect(ws.locator('.file-node', { hasText: 'server.ts' })).toBeVisible();
    await filter.fill('');

    await harness.app.evaluate(() => void ((globalThis as any).__fail.dir = 'deeply'));
    await ws.locator('.file-node', { hasText: /^src$/ }).click();
    await ws.locator('.file-node', { hasText: 'deeply' }).click();
    const again = ws.getByRole('button', { name: /^Retry reading/ });
    await expect(again).toBeVisible();
    await harness.app.evaluate(() => void ((globalThis as any).__fail.dir = ''));
    await again.click();
    await expect(ws.locator('.file-node', { hasText: 'nested' })).toBeVisible();

    await ws.locator('.file-node', { hasText: 'server.ts' }).click();
    const status = page.locator('.file-server');
    await status.getByRole('button', { name: 'Start' }).click();
    await expect(status).toContainText('fake-ls isn’t installed');
    await status.getByRole('button', { name: 'Copy install command' }).click();
    await expect.poll(() => clipboard(harness)).toBe('npm i -g fake-ls');
    await harness.app.evaluate(() => void ((globalThis as any).__lsp.answer = { ok: false, reason: 'failed', message: 'it crashed' }));
    const before = await opened();
    await status.getByRole('button', { name: 'Check again' }).click();
    await expect(status).toContainText('couldn’t start: it crashed');
    await status.getByRole('button', { name: 'Restart' }).click();
    await expect.poll(opened).toBeGreaterThan(before + 1);
  });
});

test.describe('plan from a reply', () => {
  test.use({ harnesses: 'codex', seed: { uiState: { summaryOpen: true } } });

  test('Use latest reply as plan opens the reply as the plan', async ({ page }) => {
    await chat(page, 'warm up');
    await sessionPanel(page, 'View plan');
    const pane = page.locator('.plan-pane');
    await pane.getByRole('button', { name: 'Use latest reply as plan' }).click();
    await expect(pane).toContainText('fake-codex: warm up');
  });
});

test.describe('a plan with a file', () => {
  test.use({ harnesses: 'claude', seed: { uiState: { summaryOpen: true } } });

  test("the plan file's name opens the file", async ({ page }) => {
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel').getByText('Plan mode', { exact: true }).click();
    await composer(page).fill('PLAN propose a small change');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('main').locator('.plan-card')).toBeVisible();
    await page.locator('.summary-panel').locator('button.summary-plan').click();
    await page.locator('.plan-pane').getByRole('button', { name: 'fake-plan.md' }).click();
    await expect(page.locator('.tb-tab-list')).toContainText('fake-plan.md');
    await expect(page.locator('.side-pane')).toContainText('propose a small change');
  });
});

const LONG_CHAT = '0199aaaa-0000-7000-8000-000000000001';
test.describe('outputs of a long chat', () => {
  test.use({
    harnesses: 'codex',
    seed: { uiState: { summaryOpen: true } },
    env: {
      FAKE_CODEX_THREADS: JSON.stringify([
        {
          id: LONG_CHAT,
          name: 'A long chat',
          turns: Array.from({ length: 40 }, (_, n) => ({
            text: `turn ${n}`,
            items: [
              { type: 'userMessage', id: `u${n}`, content: [{ type: 'text', text: `turn ${n}` }] },
              ...(n === 0
                ? [
                    {
                      type: 'fileChange',
                      id: 'f0',
                      status: 'completed',
                      changes: [{ path: '/tmp/oldest-output.txt', kind: { type: 'add' }, diff: 'old\n' }],
                    },
                  ]
                : []),
              { type: 'agentMessage', id: `a${n}`, phase: 'final_answer', text: `reply ${n}` },
            ],
          })),
        },
      ]),
    },
  });

  test('Load earlier outputs lists the older files', async ({ page }) => {
    await page.getByRole('complementary').getByRole('button', { name: 'A long chat' }).click();
    await expect(page.getByRole('main').getByText('reply 39', { exact: true })).toBeVisible();
    await sessionPanel(page, 'Outputs');
    const outputs = page.getByRole('region', { name: 'Session outputs' });
    await expect(outputs).not.toContainText('oldest-output.txt');
    await outputs.getByRole('button', { name: 'Load earlier outputs' }).click();
    await expect(outputs).toContainText('oldest-output.txt');
  });
});

const ARTIFACT = 'https://claude.ai/artifact/0a21f3e3-1b2c-4d5e-8f90-123456789abc';
test.describe('an artifact while signed out', () => {
  test.use({ harnesses: 'claude' });

  test('Sign in to claude.ai loads the sign-in in the pane', async ({ page, harness }) => {
    await harness.app.evaluate(({ session, net }) => {
      session
        .fromPartition('persist:browser')
        .protocol.handle('https', (req) =>
          new URL(req.url).hostname === 'claude.ai'
            ? new Response('<!doctype html><title>Log in</title><h1>Log in</h1>', { headers: { 'content-type': 'text/html' } })
            : net.fetch(req, { bypassCustomProtocolHandlers: true }),
        );
    });
    await composer(page).fill(`CUCALL show_pane ${JSON.stringify({ pane: 'artifact', url: ARTIFACT })}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const pane = page.locator('.artifact-pane');
    await pane.getByRole('button', { name: 'Sign in to claude.ai' }).click();
    await expect(pane.locator('.artifact-wall')).toHaveCount(0);
    await expect
      .poll(() =>
        harness.app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .map((w) => w.getURL())
            .join(' '),
        ),
      )
      .toContain('https://claude.ai/');
  });
});

test.describe('a canvas', () => {
  test.use({ harnesses: 'codex' });

  test('its link opens and its file action opens the file', async ({ page, harness }) => {
    await captureExternal(harness);
    const folder = path.join(harness.dir, 'home', 'canvas-project');
    const canvas = path.join(harness.dir, 'home', '.cursor', 'projects', 'canvas-project', 'canvases', 'links.canvas.tsx');
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(path.dirname(canvas), { recursive: true });
    const target = path.join(folder, 'opened-from-canvas.txt');
    fs.writeFileSync(target, 'hello\n');
    fs.writeFileSync(
      canvas,
      `import { Link, useCanvasAction } from 'cursor/canvas';
      export default function Links() {
        const act = useCanvasAction();
        return <div><Link href="https://example.com/canvas-docs">Canvas docs</Link>
          <button onClick={() => act({ type: 'openFile', path: ${JSON.stringify(target)} })}>Open the notes</button></div>;
      }`,
    );
    await harness.app.evaluate(({ dialog }, project) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [project] })) as any;
    }, folder);
    await page.getByRole('complementary').getByRole('button', { name: 'Add a project folder' }).click();
    await composer(page).fill(`[Canvas links](${pathToFileURL(canvas).href})`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.locator('.assistant-message').getByRole('link', { name: 'Canvas links', exact: true }).click();
    const frame = page.frameLocator('iframe[title="Canvas preview"]').last();
    await frame.getByRole('button', { name: 'Open the notes' }).click();
    await expect(page.locator('.side-pane')).toContainText('opened-from-canvas.txt');
    await page.locator('.tb-tab-list').getByText('links.canvas.tsx').click();
    await frame.getByRole('link', { name: 'Canvas docs' }).click();
    await expect.poll(() => linkWent(harness)).toContain('example.com/canvas-docs');
  });
});
