// CUJ issues-page against a fake gh: the Issues page says each state (loading, signed out, empty, a tracker not connected, no matching checkout), shows an issue with its comments, and "Start in new chat" picks it so the first message carries its text, on Claude Code and on Codex.
// e2e-covers: src/components/pages/Issues.tsx src/components/pages/issues/IssueDetail.tsx src/components/pages/issues/startIssue.ts electron/platform/codeHost/github/issues.cjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { claudeChatMessages, claudeTextOf } from './fixtures/claudeChat';
import { fakeGhBin } from './fixtures/fakeGh';
import { openHarnessList } from './fixtures/harnessPicker';
import { withPath } from './fixtures/nodeCommand';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { sizeViewport } from './fixtures/window';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-issues-'));
const SIGNED_OUT = path.join(DIR, 'signed-out');
const HOLD = path.join(DIR, 'hold');
const NO_ISSUES = path.join(DIR, 'no-issues');
const { dir: BIN } = fakeGhBin(DIR, {
  FAKE_GH_SIGNED_OUT: SIGNED_OUT,
  FAKE_GH_HOLD: HOLD,
  FAKE_GH_NO_ISSUES: NO_ISSUES,
});

test.use({
  harnesses: 'both',
  shellPath: [BIN],
  env: { PATH: withPath([BIN]) },
  seed: { uiState: { prefs: SYSTEM_THEME.prefs } },
});
test.beforeEach(() => {
  for (const f of [SIGNED_OUT, HOLD, NO_ISSUES]) fs.rmSync(f, { force: true });
});

// each state in both themes
const shot = async (page: Page, app: Harness['app'], name: string) => shootBoth(page, app, name);
const sidebar = (page: Page) => page.getByRole('complementary');

async function addProject(h: Harness) {
  const folder = path.join(h.dir, 'home', 'work', 'demo');
  fs.mkdirSync(folder, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder });
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/acme/demo.git');
  git('-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'start');
  await h.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [f],
    })) as any;
  }, folder);
  await sidebar(h.page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(h.page).locator('.project-row', { hasText: 'demo' })).toBeVisible();
}

// the sidebar's header menu lists the app's pages
async function openIssues(page: Page) {
  await page.locator('.sidebar-title').click();
  await page.getByRole('menuitem', { name: 'Issues', exact: true }).click();
}

/** Linear as connected, answering from here: the list has a late due date, a blocked issue and one due soon; the issue has comments. */
async function connectFakeLinear(app: Harness['app']) {
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await app.evaluate(
    (_e, { file, soon }) => {
      const { setLinear } = (process as any).mainModule.require(file);
      const node = (n: number, title: string, more: Record<string, unknown>) => ({
        identifier: `ENG-${n}`,
        title,
        url: `https://linear.app/acme/issue/ENG-${n}/x`,
        updatedAt: '2026-10-19T10:00:00Z',
        state: { name: 'In Progress' },
        team: { name: 'Web' },
        labels: {
          nodes: [
            { name: 'design', color: '#8e44ad' },
            { name: 'ui', color: '#2980b9' },
          ],
        },
        dueDate: null,
        inverseRelations: { nodes: [] },
        ...more,
      });
      const nodes = [
        node(12, 'Dark mode for the settings page', {
          dueDate: '2020-01-05',
          inverseRelations: {
            nodes: [{ type: 'blocks', issue: { state: { type: 'started' } } }],
          },
        }),
        node(15, 'Keyboard shortcuts cheat sheet', { dueDate: soon }),
        node(16, 'Onboarding copy review', {}),
      ];
      const comment = (id: string, name: string, body: string, createdAt: string) => ({ id, body, createdAt, url: null, user: { name } });
      setLinear({
        status: () => ({ connected: true }),
        query: async (q: string, vars?: { id: string }) =>
          q.includes('viewer')
            ? {
                ok: true,
                data: {
                  viewer: {
                    assignedIssues: { nodes },
                    createdIssues: { nodes: [] },
                  },
                },
              }
            : {
                ok: true,
                data: {
                  issue: {
                    ...(nodes.find((n) => n.identifier === vars?.id) ?? nodes[0]),
                    description: 'The settings page stays **light** in a dark window.',
                    creator: { name: 'Mia' },
                    comments: {
                      nodes: [
                        comment('c2', 'Noor', 'I can take this on Monday.', '2026-10-19T12:00:00Z'),
                        comment('c1', 'Mia', 'Needs the new tokens first.', '2026-10-19T11:00:00Z'),
                      ],
                    },
                  },
                },
              },
      });
    },
    { file: path.resolve('electron/platform/startSource.cjs'), soon },
  );
}

test('issues-page: Linear list with a late and a coming due date and a blocked issue, and an issue with its comments, also at 1024x682', async ({
  page,
  harness,
}) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await connectFakeLinear(harness.app);
  await openIssues(page);
  await page.getByRole('tab', { name: 'Linear', exact: true }).click();
  const late = page.locator('.review-pr-row', {
    hasText: 'Dark mode for the settings page',
  });
  await expect(late).toContainText('Blocked');
  await expect(late).toContainText('Due Jan 5, 2020');
  await expect(page.locator('.review-pr-row', { hasText: 'Keyboard shortcuts' })).toContainText('Due ');
  await shot(page, harness.app, '15-linear-list');
  // the arrow keys move through the rows from the search box and Enter opens the one on
  await page.getByRole('combobox', { name: 'Search issues' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { selected: true })).toContainText('Keyboard shortcuts');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Keyboard shortcuts cheat sheet' })).toBeVisible();
  await late.click();
  await expect(page.getByText('I can take this on Monday.')).toBeVisible();
  await expect(page.getByText('design', { exact: true })).toBeVisible();
  await shot(page, harness.app, '16-linear-issue-comments');
  await sizeViewport(page, harness, 1024, 682);
  await shot(page, harness.app, '17-issue-1024x682');
});

test('issues-page: nothing assigned', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  fs.writeFileSync(NO_ISSUES, '');
  await openIssues(page);
  await expect(page.getByText('Nothing assigned to you')).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, harness.app, '18-nothing-assigned');
});

test('issues-page: a pasted number that is a pull request opens the pull request page', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openIssues(page);
  await expect(page.locator('.review-pr-row', { hasText: 'Parser crashes' })).toBeVisible({ timeout: 30_000 });
  const box = page.getByRole('combobox', { name: 'Search issues' });
  await box.fill('https://github.com/acme/demo/issues/7');
  await box.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Search issues' })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('.sidebar-title', { hasText: 'Code Review' })).toBeVisible();
});

test('issues-page: loading, signed out, empty, a tracker not connected, and an issue with no checkout', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  fs.writeFileSync(HOLD, '');
  await openIssues(page);
  await expect(page.getByRole('status', { name: 'Loading issues' })).toBeVisible();
  await shot(page, harness.app, '01-loading');
  fs.writeFileSync(SIGNED_OUT, '');
  fs.rmSync(HOLD);
  await expect(page.getByRole('alert').filter({ hasText: 'gh auth login' })).toBeVisible({ timeout: 30_000 });
  await shot(page, harness.app, '02-signed-out');
  fs.rmSync(SIGNED_OUT);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  const row = page.locator('.review-pr-row', { hasText: 'Parser crashes' });
  await expect(row).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Mentioned', exact: true }).click();
  await expect(page.getByText('No open issues mention you')).toBeVisible();
  await shot(page, harness.app, '03-empty');
  await page.getByRole('tab', { name: 'Linear', exact: true }).click();
  await expect(page.getByText('Connect Linear to see your issues.')).toBeVisible();
  await shot(page, harness.app, '04-linear-not-connected');
  await page.getByRole('tab', { name: 'GitHub', exact: true }).click();
  await page.getByRole('button', { name: 'Assigned', exact: true }).click();
  await row.click();
  await expect(page.getByText('Seen it too.')).toBeVisible();
  await shot(page, harness.app, '05-issue');
  await page.getByRole('button', { name: 'Start in new chat', exact: true }).click();
  await expect(page.getByText('Add a project with a checkout of acme/demo first.')).toBeVisible();
  await shot(page, harness.app, '06-no-checkout');
});

for (const [who, model, fake] of [
  ['Claude Code', 'Fake Sonnet', 'fake-claude'],
  ['Codex', 'Fake Model One', 'fake-codex'],
] as const) {
  test(`issues-page on ${who}: Start in new chat picks the issue and the first message carries its text`, async ({ page, harness }) => {
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await addProject(harness);
    await expect(page.getByRole('button', { name: 'Change project: demo' })).toBeVisible();
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: who }).click();
    await page.locator('.hp-models .menu-item', { hasText: model }).click();
    await page.keyboard.press('Escape');
    await openIssues(page);
    await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click();
    await page.getByRole('button', { name: 'Start in new chat', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Branch: #31 / })).toBeVisible();
    await shot(page, harness.app, '07-picked');
    const composer = page.getByRole('textbox', {
      name: 'Message',
      exact: true,
    });
    await composer.fill('fix it');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(
      page
        .getByRole('main')
        .getByText(new RegExp(`^${fake}:`))
        .first(),
    ).toBeVisible({ timeout: 60_000 });
    const sent = () =>
      fake === 'fake-codex'
        ? JSON.stringify(harness.codexLog().filter((e) => e.method === 'turn/start'))
        : claudeChatMessages(harness).map(claudeTextOf).join('\n');
    await expect.poll(sent).toContain('This chat starts from GitHub issue #31 in acme/demo');
    expect(sent()).toContain('fix it');
    await shot(page, harness.app, '08-chat');
  });
}

test('issues-page: repository filter that is remembered, a blocked issue with colored labels, a closed one with its reason, a pasted link, and the palette entry', async ({
  page,
  harness,
}) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openIssues(page);
  await expect(page.locator('.review-pr-row', { hasText: 'Parser crashes' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.review-pr-row', { hasText: 'Docs typo' })).toBeVisible();
  await shot(page, harness.app, '09-list');
  // narrow to one repository: the choice is what the page comes back to
  await page.getByRole('button', { name: 'Filter by repository' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'acme/web' }).click();
  await expect(page.locator('.review-pr-row', { hasText: 'Parser crashes' })).toHaveCount(0);
  await shot(page, harness.app, '10-filtered');
  await page.getByRole('button', { name: 'Back to chats' }).click();
  await openIssues(page);
  await expect(page.getByRole('button', { name: 'Filter by repository' })).toContainText('acme/web');
  await page.getByRole('button', { name: 'Filter by repository' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'All repositories' }).click();
  // typing narrows the list
  await page.getByRole('combobox', { name: 'Search issues' }).fill('pricing');
  await expect(page.locator('.review-pr-row')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Search issues' }).fill('');
  // an issue with a blocker and colored labels
  await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click();
  await expect(page.getByText('Blocked', { exact: true })).toBeVisible();
  await expect(page.getByText('parser', { exact: true })).toBeVisible();
  await shot(page, harness.app, '11-issue-blocked');
  // a pasted link opens an issue that is in no list, and says why it closed
  await page.getByRole('combobox', { name: 'Search issues' }).fill('https://github.com/acme/demo/issues/32');
  await page.locator('.review-pr-row', { hasText: 'Open acme/demo #32' }).click();
  await expect(page.getByText('Not planned', { exact: true })).toBeVisible();
  await shot(page, harness.app, '12-issue-closed');
  // the search palette lists the page
  await page.getByRole('button', { name: 'Back to chats' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await page.getByRole('combobox', { name: 'Search chats' }).fill('issues');
  await expect(page.locator('.palette-item', { hasText: 'Issues' })).toBeVisible();
});

test('issues-page: Start in new worktree makes the chat start on a branch of its own', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await addProject(harness);
  await openIssues(page);
  await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click();
  await page.getByRole('button', { name: 'Start in new worktree', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Branch: #31 / })).toBeVisible();
  await shot(page, harness.app, '13-worktree-picked');
});

test('issues-page: a failed read says so and offers Retry', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  fs.writeFileSync(SIGNED_OUT, '');
  await openIssues(page);
  await expect(page.getByRole('alert').filter({ hasText: 'gh auth login' })).toBeVisible({ timeout: 30_000 });
  await shot(page, harness.app, '14-failed');
});
