// The Plugins page's ways out and ways back: every dialog's Cancel, X, Escape and backdrop, the detail page's breadcrumb and main switch, and each failed read's Retry.
// e2e-covers: src/components/plugins/StorePage.tsx src/components/plugins/PluginDetail.tsx src/components/plugins/TrustDialog.tsx src/components/plugins/ConfirmDialog.tsx src/components/plugins/AddMarketplaceDialog.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { stand } from './fixtures/standIpc';

test.use({
  harnesses: 'claude',
  mainRequire: [path.resolve('tests/e2e/fixtures/sweep-work-faults.cjs')],
  seed: {
    files: (dirs: Dirs) => {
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
      write('notes-kit/hooks/hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo stopped' }] }] } }));
    },
  },
});

const fail = (harness: Harness, channel: string | null) =>
  harness.app.evaluate((_e, c) => void ((globalThis as any).__fail = c ? { [c]: true } : {}), channel);
const plugins = (page: Page) =>
  page.evaluate(async () => (await (window as any).native.plugins.list()).plugins.filter((p: any) => p.origin !== 'builtin'));
const markets = (page: Page) => page.evaluate(async () => (await (window as any).native.plugins.catalog()).marketplaces.length as number);

/** Leaves a dialog the four ways, opening it again before each. */
async function everyWayOut(page: Page, dialog: Locator, open: () => Promise<unknown>) {
  for (const leave of [
    () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => dialog.getByRole('button', { name: 'Close dialog' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(5, 300),
  ]) {
    await open();
    await expect(dialog).toBeVisible();
    await leave();
    await expect(dialog).toHaveCount(0);
  }
}

test('sweep-work: with no plugin at all the Installed tab leads to Discover', async ({ page, harness }) => {
  // every install ships some plugin of MoPilot's own, so a list with none is stood in for
  await stand(harness, { 'plugins:list': { value: { plugins: [], error: null } } });
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await page.locator('.plugin-store-bar .segmented button', { hasText: 'Installed' }).click();
  await page.getByRole('button', { name: 'Discover plugins' }).click();
  await expect(page.locator('.plugin-store-bar .segmented button.on')).toHaveText('Discover');
});

test('sweep-work: the plugin dialogs close without doing anything, and the detail page and failed reads lead back', async ({
  page,
  harness,
}) => {
  test.setTimeout(300_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await fail(harness, 'plugins:list');
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  const main = page.getByRole('main');
  await expect(main).toContainText('disk gone', { timeout: 30_000 });
  await fail(harness, null);
  await main.getByRole('button', { name: 'Retry' }).click();
  await expect(main).not.toContainText('disk gone');

  const seg = (name: string) => page.locator('.plugin-store-bar .segmented button', { hasText: name }).click();
  await seg('Discover');

  const add = page.getByRole('dialog', { name: 'Add marketplace' });
  const openAdd = () => page.getByRole('button', { name: 'Add marketplace' }).first().click();
  const before = await markets(page);
  await everyWayOut(page, add, openAdd);
  expect(await markets(page)).toBe(before);
  await openAdd();
  await add.getByLabel('Marketplace source').fill(path.join(harness.env.HOME, 'acme-market'));
  await add.getByLabel('Marketplace source').press('Enter');

  const review = page.getByRole('dialog', { name: 'Install Notes Kit' });
  const openReview = () => page.getByRole('button', { name: 'Install Notes Kit' }).click();
  await everyWayOut(page, review, openReview);
  expect(await plugins(page)).toHaveLength(0);
  await openReview();
  const config = review.locator('.plugin-trust-config');
  await expect(config.locator('li').first()).toBeHidden();
  await config.getByText('Full configuration').click();
  await expect(config.locator('li').first()).toContainText('echo stopped');
  await review.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(review).toHaveCount(0);

  await seg('Installed');
  const card = () => page.locator('.plugin-card', { hasText: 'Notes Kit' }).click();
  await card();
  await page.locator('.pd-crumb', { hasText: 'Plugins' }).click();
  await card();
  const onOff = page.getByRole('switch', { name: 'Notes Kit on or off' });
  await onOff.click();
  await expect.poll(async () => (await plugins(page))[0].enabled).toBe(false);
  await onOff.click();
  await expect.poll(async () => (await plugins(page))[0].enabled).toBe(true);

  const confirm = page.locator('.mk-dialog');
  await everyWayOut(page, confirm, () => page.getByRole('button', { name: 'Uninstall', exact: true }).click());
  expect(await plugins(page)).toHaveLength(1);

  // a store that stops reading while the page is open offers its Retry there
  await fail(harness, 'plugins:list');
  await onOff.click();
  const retry = page.getByRole('button', { name: /Couldn't read the plugin store\. Retry/ });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await fail(harness, null);
  await retry.click();
  await expect(onOff).toBeVisible();

  // uninstalled from elsewhere while its page is open
  await page.evaluate(async () => {
    const { plugins: list } = await (window as any).native.plugins.list();
    await (window as any).native.plugins.uninstall(list.find((p: any) => p.spec?.name === 'notes-kit').id);
  });
  await page.getByRole('button', { name: "This plugin isn't installed. Back to Plugins" }).click({ timeout: 30_000 });
  await expect(page.locator('.plugin-store-bar')).toBeVisible();

  await seg('Marketplaces');
  const count = await markets(page);
  await everyWayOut(page, confirm, () => main.getByRole('button', { name: 'Remove', exact: true }).last().click());
  expect(await markets(page)).toBe(count);
});
