// The rest of the full pages' buttons, each in its own setup: a Codex Cloud task, the scheduled page's two Retry buttons, the background task pane, and a plugin's switch for each agent.
// e2e-covers: src/styles/app/sidebar.css src/components/pages/CloudTask.tsx src/components/pages/scheduled/ScheduledNav.tsx src/components/pages/scheduled/TaskDetail.tsx src/components/tasks/TasksTab.tsx src/components/plugins/PluginDetail.tsx
// e2e-runner: nightly
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { pickSidebarMenuItem } from './fixtures/sidebar';

const fail = (harness: Harness, channel: string | null) =>
  harness.app.evaluate((_e, c) => void ((globalThis as any).__fail = c ? { [c]: true } : {}), channel);

test.describe('Codex Cloud', () => {
  test.use({
    harnesses: 'codex',
    mainRequire: [path.resolve('tests/e2e/fixtures/sweep-work-cloud.cjs')],
    seed: {
      codexThreads: [{ id: '019b0000-0000-7000-8000-000000000091', cwd: 'projects/app', name: 'Local chat', turns: ['local'] }],
      files: (dirs: Dirs) => {
        const local = path.join(dirs.home, 'projects/app');
        fs.mkdirSync(local, { recursive: true });
        execFileSync('git', ['init', local]);
        execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/app.git'], { cwd: local });
        fs.writeFileSync(
          path.join(dirs.userData, 'projects.json'),
          JSON.stringify({ projects: [{ id: 'sweep-project', name: 'Sweep project', path: local }] }),
        );
      },
    },
  });

  test('sweep-work: a cloud task refreshes, opens on the web and applies into the folder it names', async ({ page, harness }) => {
    test.setTimeout(180_000);
    const opened = await captureExternal(harness);
    await page.locator('[data-sidebar-cloud="task_sweep"]').click({ timeout: 45_000 });
    await expect(page.locator('.cloud-title')).toHaveText('Cloud sweep task');
    const reads = () => harness.app.evaluate(() => (globalThis as any).__diffReads as number);
    await expect.poll(reads).toBeGreaterThan(0);
    const before = await reads();
    await page.getByTitle('Refresh').click();
    await expect.poll(reads).toBeGreaterThan(before);
    await page.getByRole('button', { name: /Open in ChatGPT/ }).click();
    await expect.poll(opened).toContain('https://chatgpt.com/codex/tasks/task_sweep');
    await page.getByRole('button', { name: 'Apply locally' }).click();
    const applied = () => harness.app.evaluate(() => ((globalThis as any).__applied ?? []) as [string, string][]);
    await expect.poll(async () => (await applied()).length).toBe(1);
    const [[id, cwd]] = await applied();
    expect(id).toBe('task_sweep');
    await expect(page.getByText(`Applied the changes to ${path.basename(cwd)}`)).toBeVisible();
  });
});

test.describe('scheduled reads that fail', () => {
  test.use({ harnesses: 'both', mainRequire: [path.resolve('tests/e2e/fixtures/sweep-work-faults.cjs')] });

  test('sweep-work: the task list and a task’s runs each say they failed, and Retry reads them', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await fail(harness, 'automation:list');
    await page.getByRole('button', { name: 'Scheduled' }).first().click();
    const nav = page.getByRole('complementary');
    await expect(nav.getByRole('alert')).toContainText('disk gone', { timeout: 30_000 });
    await fail(harness, null);
    await nav.getByRole('button', { name: 'Retry' }).click();
    await expect(nav.getByText('No scheduled tasks')).toBeVisible();

    await page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();
    const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
    await dialog.getByPlaceholder('Instructions...').fill('sweep runs');
    await fail(harness, 'automation:runs');
    await dialog
      .getByRole('button', { name: /^Save|Create|Schedule$/ })
      .last()
      .click();
    const detail = page.locator('.task-detail');
    await expect(detail).toContainText('Couldn’t read the runs', { timeout: 30_000 });
    await fail(harness, null);
    await detail.getByRole('button', { name: 'Retry' }).click();
    await expect(detail).toContainText('No runs yet');
  });

  test('sweep-work: a task started by an event saves the trigger it shows', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await page.getByRole('button', { name: 'Scheduled' }).first().click();
    await page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();
    const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
    await dialog.getByPlaceholder('Instructions...').fill('sweep event');
    await dialog
      .getByRole('button', { name: /Starts|On a schedule/ })
      .first()
      .click();
    await page.getByText('On an event', { exact: true }).click();
    await dialog
      .getByRole('button', { name: /^Save|Create|Schedule$/ })
      .last()
      .click();
    await expect(page.locator('.task-detail')).toContainText('A check fails on my pull request', { timeout: 30_000 });
  });

  test('sweep-work: Code Review says its lists failed, and Retry reads them', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await fail(harness, 'gh:run');
    await pickSidebarMenuItem(page, 'Code Review');
    const failed = page.getByRole('complementary').getByRole('alert');
    await expect(failed).toContainText('disk gone', { timeout: 30_000 });
    await fail(harness, null);
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(failed).toHaveCount(0);
  });
});

test.describe('the background task pane', () => {
  test.use({ harnesses: 'claude' });
  const send = async (page: Page, text: string) => {
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill(text);
    await expect(composer).toHaveText(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };

  test('sweep-work: the task pane expands, opens in its own window and clears what finished', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await send(page, 'start BGTASK auth');
    await page.locator('.tasks-count').click();
    // an agent's transcript in the pane is what opens in a window of its own
    await page.locator('.task-card.running .task-opener').click();
    const window = harness.app.waitForEvent('window');
    await page.getByRole('button', { name: 'Open in new window' }).click();
    await (await window).close();
    await page.locator('.tasks-tab').getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Stop Explore auth', exact: true }).click();
    await expect(page.locator('.tasks-finished-toggle')).toBeVisible();
    await page.getByRole('button', { name: 'Expand', exact: true }).click();
    await page.getByRole('button', { name: 'Collapse', exact: true }).click();
    await page.getByRole('button', { name: 'Clear finished tasks' }).click();
    await expect(page.locator('.tasks-finished-toggle')).toHaveCount(0);
  });
});

test.describe('the background task question and pane', () => {
  test.use({ harnesses: 'claude' });
  test('sweep-work: Cancel keeps the tasks, the finished list folds and Close shuts the pane', async ({ page }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('start BGTASK auth');
    await expect(composer).toHaveText('start BGTASK auth');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const pill = page.locator('.tasks-count');
    await expect(pill).toContainText('1 running task');
    await composer.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const bar = page.locator('.tasks-bar');
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await expect(bar).toHaveCount(0);
    await expect(pill).toContainText('1 running task');

    await pill.click();
    await page.getByRole('button', { name: 'Stop Explore auth', exact: true }).click();
    const toggle = page.locator('.tasks-finished-toggle');
    await expect(toggle).toBeVisible();
    const open = (await toggle.getAttribute('aria-expanded')) === 'true';
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', String(!open));
    await expect(page.locator('.task-card.finished')).toHaveCount(open ? 0 : 1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', String(open));

    const tab = page.locator('.tasks-tab');
    await tab.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(tab).toHaveCount(0);
  });
});

test.describe('a background workflow', () => {
  test.use({ harnesses: 'claude' });
  // only a workflow or a monitor gets a line in the chat: a command or an agent is told by its own step's row
  test('sweep-work: the workflow’s line in the chat opens and closes the task pane', async ({ page }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('start BGWORKFLOW release');
    await expect(composer).toHaveText('start BGWORKFLOW release');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const line = page.getByRole('main').locator('button.task-event-inline, button.task-event-card').last();
    await line.click({ timeout: 45_000 });
    const tab = page.locator('.tasks-tab');
    await expect(tab).toBeVisible();
    await line.click();
    await expect(tab).toBeHidden();
  });
});

test.describe('a Git marketplace', () => {
  const URL = 'https://example.test/acme.git';
  const SOURCE = (home: string) => path.join(home, 'acme-git');
  const publish = (home: string, names: string[]) => {
    const at = SOURCE(home);
    fs.mkdirSync(path.join(at, '.claude-plugin'), { recursive: true });
    const plugins = names.map((name) => ({ name, description: 'Notes.', source: './kit' }));
    fs.writeFileSync(path.join(at, '.claude-plugin/marketplace.json'), JSON.stringify({ name: 'acme', plugins }));
    fs.mkdirSync(path.join(at, 'kit/.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(at, 'kit/.claude-plugin/plugin.json'), JSON.stringify({ name: 'kit', version: '1.0.0' }));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: at });
    if (!fs.existsSync(path.join(at, '.git'))) git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', names.join(' '));
  };
  test.use({
    harnesses: 'claude',
    mainRequire: [path.resolve('tests/e2e/fixtures/sweep-work-faults.cjs')],
    seed: {
      files: (dirs: Dirs) => {
        publish(dirs.home, ['first-kit']);
        // Git answers the test address from the folder, so the app runs its real clone and fetch
        fs.writeFileSync(path.join(dirs.home, '.gitconfig'), `[url "${SOURCE(dirs.home)}"]\n\tinsteadOf = ${URL}\n`);
      },
    },
  });

  test('sweep-work: Update reads what the marketplace added since', async ({ page, harness }) => {
    test.setTimeout(240_000);
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    const seg = (name: string) => page.locator('.plugin-store-bar .segmented button', { hasText: name }).click();
    await seg('Discover');
    await page.getByRole('button', { name: 'Add marketplace' }).first().click();
    const add = page.getByRole('dialog', { name: 'Add marketplace' });
    await add.getByLabel('Marketplace source').fill(URL);
    await add.getByLabel('Marketplace source').press('Enter');
    await expect(add).toHaveCount(0, { timeout: 45_000 });
    await seg('Marketplaces');
    const main = page.getByRole('main');
    await expect(main).toContainText('1 plugin', { timeout: 45_000 });
    publish(harness.env.HOME, ['first-kit', 'second-kit']);
    const hold = (on: boolean) =>
      harness.app.evaluate((_e, held) => void ((globalThis as any).__hold = held ? { 'plugins:marketplaceUpgrade': true } : {}), on);
    await hold(true);
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    const busy = page.getByRole('button', { name: 'Updating…' });
    await expect(busy).toBeDisabled();
    await busy.click({ force: true });
    await hold(false);
    await expect(main).toContainText('2 plugins', { timeout: 45_000 });
    expect(await harness.app.evaluate(() => (globalThis as any).__calls['plugins:marketplaceUpgrade'])).toBe(1);
  });
});

test.describe('a plugin per agent', () => {
  test.use({
    harnesses: 'both',
    acp: { opencode: {}, antigravity: {} },
    seed: {
      files: (dirs: Dirs) => {
        // the fake Codex then takes MoPilot's marketplace, so an install reaches it
        fs.writeFileSync(path.join(dirs.codexHome, 'fake-marketplace-add'), '');
        const write = (file: string, text: string) => {
          const at = path.join(dirs.home, 'acme-market', file);
          fs.mkdirSync(path.dirname(at), { recursive: true });
          fs.writeFileSync(at, text);
        };
        write(
          '.claude-plugin/marketplace.json',
          JSON.stringify({ name: 'acme', plugins: [{ name: 'notes-kit', description: 'Notes.', source: './notes-kit' }] }),
        );
        write('notes-kit/.claude-plugin/plugin.json', JSON.stringify({ name: 'notes-kit', version: '1.0.0', description: 'Notes.' }));
        write('notes-kit/skills/tidy/SKILL.md', '---\nname: tidy\ndescription: Tidy notes\n---\nTidy.');
      },
    },
  });

  test('sweep-work: each agent’s switch on an installed plugin turns it off', async ({ page, harness }) => {
    test.setTimeout(240_000);
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    const seg = (name: string) => page.locator('.plugin-store-bar .segmented button', { hasText: name }).click();
    await seg('Discover');
    await page.getByRole('button', { name: 'Add marketplace' }).first().click();
    const add = page.getByRole('dialog', { name: 'Add marketplace' });
    await add.getByLabel('Marketplace source').fill(path.join(harness.env.HOME, 'acme-market'));
    await add.getByLabel('Marketplace source').press('Enter');
    await page.getByRole('button', { name: 'Install Notes Kit' }).click();
    await page.getByRole('dialog', { name: 'Install Notes Kit' }).getByRole('button', { name: 'Install', exact: true }).click();
    await seg('Installed');
    await page.locator('.plugin-card', { hasText: 'Notes Kit' }).click();
    const rows = page.locator('.plugin-harness');
    await expect(rows.first()).toBeVisible({ timeout: 45_000 });
    const names = await rows.allInnerTexts();
    console.log('plugin rows:', JSON.stringify(names));
    await expect(rows.filter({ hasText: /^Codex/ })).not.toContainText(/Couldn.t install/);
    await expect.poll(() => harness.codexLog().filter((e) => e.method === 'plugin/install').length).toBeGreaterThan(0);
    const switches = page.locator('.plugin-harness [role="switch"][aria-checked="true"]:not([disabled])');
    const on = await switches.count();
    expect(on).toBeGreaterThan(0);
    for (let left = on; left > 0; left--) {
      await switches.first().click();
      await expect(switches).toHaveCount(left - 1, { timeout: 30_000 });
    }
    // each agent's own switch is what was saved, by name
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await (window as any).native.plugins.list()).plugins.find((p: any) => p.spec?.name === 'notes-kit')?.harnesses,
        ),
      )
      .toEqual({ codex: false, claude: false, acp: false });
  });
});
