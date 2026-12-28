// Controls that other specs press against a stand-in for main, pressed here with main's own handlers in the states that really occur (#6713):
// what an import brought into a named browser profile, a folder and saved lists that cannot be read, a Retry without disk space, a bot's Forget.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { send } from './fixtures/mm3Journey';

const button = (in_: Page | Locator, name: string) => in_.getByRole('button', { name, exact: true });

async function settings(page: Page, section: string) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, section);
}

test.describe('what an import brought into a named browser profile', () => {
  const WORK = '0badc0de';
  const SITES = { shared: ['a.test'], work: ['b.test', 'c.test'] };
  const record = (sites: string[]) => ({
    version: 1,
    cookies: Object.fromEntries(sites.map((site) => [site, { source: 'chrome', importedAt: 1, entries: [[site, 'sid', '/', false]] }])),
    last: null,
  });
  test.use({
    harnesses: 'codex',
    seed: {
      userData: {
        'capabilities/browser-profiles.json': { version: 1, profiles: [{ id: WORK, name: 'Work' }], chats: {}, removed: [] },
        [`capabilities/profiles/${WORK}/imports.json`]: record(SITES.work),
        'browser-import.json': record(SITES.shared),
      },
    },
  });

  /** The sites signed in to, in the shared profile and in Work: the browser's own cookies, not MoPilot's record of them. */
  const signedIn = (harness: Harness) =>
    harness.app.evaluate(
      async ({ session }, partitions) =>
        Promise.all(partitions.map(async (p) => (await session.fromPartition(p).cookies.get({ name: 'sid' })).map((c) => c.domain).sort())),
      ['persist:browser', `persist:browser-p-${WORK}`],
    );
  /** Signs both profiles in to their sites, as the import did. */
  const signIn = (harness: Harness) =>
    harness.app.evaluate(
      async ({ session }, all) => {
        for (const [partition, sites] of all)
          for (const site of sites)
            await session
              .fromPartition(partition as string)
              .cookies.set({ url: `http://${site}/`, name: 'sid', value: '1', expirationDate: Date.now() / 1000 + 86_400 });
      },
      [
        ['persist:browser', SITES.shared],
        [`persist:browser-p-${WORK}`, SITES.work],
      ] as [string, string[]][],
    );
  const imported = (page: Page) => page.getByLabel('Imported browser data');
  const line = (page: Page, site: string) => imported(page).locator('.import-data-line').filter({ hasText: site });

  test('is listed with its name; Remove takes one sign-in out of it, Remove all every one', async ({ page, harness }) => {
    page.on('dialog', (d) => void d.accept());
    await signIn(harness);
    expect(await signedIn(harness)).toEqual([['a.test'], ['b.test', 'c.test']]);
    await settings(page, 'browser');
    await expect(line(page, 'a.test')).toContainText('Signed in to a.test from Chrome: 1 cookie');
    await expect(line(page, 'b.test')).toContainText('Signed in to b.test from Chrome: 1 cookie · Work');
    await button(line(page, 'b.test'), 'Remove').click();
    await expect(line(page, 'b.test')).toHaveCount(0);
    expect(await signedIn(harness)).toEqual([['a.test'], ['c.test']]);
    await button(imported(page), 'Remove all').click();
    await expect(imported(page)).toHaveCount(0);
    expect(await signedIn(harness)).toEqual([[], []]);
  });

  test('leaves the list when its data is cleared, and Clear browsing data takes off the rest', async ({ page, harness }) => {
    page.on('dialog', (d) => void d.accept());
    await signIn(harness);
    await settings(page, 'browser');
    await expect(line(page, 'Work')).toHaveCount(2);
    await button(page, 'Clear data').click();
    await button(page.getByRole('dialog'), 'Clear data').click();
    await expect(line(page, 'Work')).toHaveCount(0);
    await expect(line(page, 'a.test')).toHaveCount(1);
    await button(page, 'Clear browsing data').click();
    await expect(imported(page)).toHaveCount(0);
    expect(await signedIn(harness)).toEqual([[], []]);
  });
});

test.describe('saved site lists that cannot be read', () => {
  const FILES = ['browser-web-permissions.json', 'browser-sites.json'];
  test.use({
    harnesses: 'codex',
    seed: {
      files: ({ userData }) => {
        const dir = path.join(userData, 'capabilities');
        fs.mkdirSync(dir, { recursive: true });
        for (const name of FILES) fs.writeFileSync(path.join(dir, name), 'not json');
      },
    },
  });

  test('say so, and are read again once they are whole', async ({ page, harness }) => {
    const save = (name: string, origins: object) =>
      fs.writeFileSync(path.join(harness.dir, 'userData', 'capabilities', name), JSON.stringify({ origins }));
    await settings(page, 'browser');
    const why = "The file that keeps them is damaged or can't be opened.";
    const permissions = page.locator('.settings-row').filter({ hasText: "Couldn't read site permissions" });
    await expect(permissions).toContainText(why);
    const table = page.getByRole('alert').filter({ hasText: "Couldn't load MoPilot site permissions" });
    await expect(table).toContainText(why);
    await expect(page.getByText('No sites', { exact: true })).toHaveCount(0);
    await expect(page.getByText('No saved sites yet.')).toHaveCount(0);
    save(FILES[0], { 'https://maps.test': ['geolocation'] });
    await button(permissions, 'Retry').click();
    await expect(page.locator('.web-permission-sites')).toContainText('https://maps.test · Location');
    save(FILES[1], { 'https://docs.test': 'read' });
    await button(table, 'Retry').click();
    await expect(table).toHaveCount(0);
    await expect(page.locator('.sites-table')).toContainText('docs.test');
  });
});

test.describe('the Files pane', () => {
  test.use({ harnesses: 'claude' });

  test('a folder without permission says so, and Retry opens it once it may be read', async ({ page, harness }) => {
    test.setTimeout(150_000);
    const { repo } = await addSweepProject(harness, false);
    const folder = path.join(repo, 'private');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'inside.txt'), 'x');
    fs.chmodSync(folder, 0o000);
    try {
      await chat(page);
      await sendAppCommand(harness, 'toggle-files');
      const files = page.locator('.files-workspace');
      await files.locator('.file-node', { hasText: /^private$/ }).click();
      const retry = files.getByRole('button', { name: /^Retry reading/ });
      await expect(retry).toHaveText('Could not read folder: Permission denied. Retry');
      fs.chmodSync(folder, 0o755);
      await retry.click();
      await expect(files.locator('.file-node', { hasText: 'inside.txt' })).toBeVisible();
    } finally {
      fs.chmodSync(folder, 0o755);
    }
  });
});

test.describe('chat data', () => {
  const PINNED = '019a0000-0000-7000-8000-000000000001';
  test.use({
    harnesses: 'codex',
    seed: {
      uiState: { pinned: { [PINNED]: true } },
      threads: { [`${PINNED}.json`]: { id: PINNED, segments: [] } },
      codexThreads: [{ id: PINNED, turns: ['an old chat'] }],
    },
  });

  test('a Retry without disk space keeps the report and its backup, and works once there is room', async ({ page, harness }) => {
    page.on('dialog', (d) => void d.accept());
    await settings(page, 'about');
    await page.getByTestId('advanced-toggle').click();
    const report = page.getByTestId('migration-report');
    await expect(report.getByTestId('migration-result')).toContainText('Finished');
    await button(report, 'Restore pre-migration data').click();
    await expect(report.getByTestId('migration-result')).toContainText('Restored from the backup');
    // only the size of the disk is made up
    const room = (free: number | null) =>
      harness.app.evaluate((_e, blocks) => {
        const disk = (process as any).getBuiltinModule('node:fs');
        const g = globalThis as any;
        g.__statfs ??= disk.statfsSync;
        disk.statfsSync = blocks === null ? g.__statfs : () => ({ bavail: blocks, bsize: 4096 });
      }, free);
    await room(0);
    await button(report, 'Retry').click();
    await expect(page.getByText('Not enough disk space to move chat data. Retrying next launch.')).toBeVisible();
    await expect(report.getByTestId('migration-result')).toContainText('Restored from the backup');
    await expect(button(report, 'Show backup')).toBeVisible();
    await room(null);
    await button(report, 'Retry').click();
    await expect(report.getByTestId('migration-result')).toContainText('Finished');
  });
});

test.describe("a bot's memory", () => {
  test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1' } });

  test('Forget takes the line it stands on, not a newer one that contains its words', async ({ page }) => {
    test.setTimeout(240_000);
    const facts = () => page.evaluate(async () => (await (window as any).native.molly.state()).bots[0].memoryFacts.map((f: any) => f.text));
    await page.getByRole('complementary').getByRole('button', { name: /^Bots/ }).click();
    // the first message of a new bot is one of its starters
    const starter = page.getByRole('button', { name: 'What needs my attention today?' });
    const words = (await starter.innerText()).trim();
    await starter.click();
    await expect(page.getByRole('main').getByText(`fake-codex: ${words}`).first()).toBeVisible({ timeout: 90_000 });
    for (const fact of ['Likes tea', 'Likes tea with milk']) {
      await expect(button(page, 'Stop')).toHaveCount(0, { timeout: 60_000 });
      await send(page, `MCPCU bot_memory_add ${JSON.stringify({ fact })}`);
      await expect.poll(facts, { timeout: 90_000 }).toContain(fact);
    }
    await page
      .getByRole('navigation', { name: 'Bot' })
      .getByRole('button', { name: /^Memory/ })
      .click();
    await button(page.getByRole('main'), 'Forget: Likes tea').click();
    await expect.poll(async () => (await facts()).filter((f: string) => f.startsWith('Likes'))).toEqual(['Likes tea with milk']);
  });
});
