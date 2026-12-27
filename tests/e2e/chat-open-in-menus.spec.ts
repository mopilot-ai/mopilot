// The chat menus' Open in (Split view, New window, the folder's apps), from a sidebar row and from the title bar, and the
// project's own Actions: each press is followed by where the chat, its folder or the command turned up.
// e2e-runner: nightly
// e2e-covers: src/components/sidebar/ThreadMenu.tsx src/components/titleBar/TitleBar.tsx src/components/titleBar/OpenInApps.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { sent, stand } from './fixtures/standIpc';
import { sizeViewport } from './fixtures/window';

const press = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true }).click();
const FILES = process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'File manager';

test('Open in from a row and from the title bar, and the project’s Actions', async ({ page, harness }) => {
  test.setTimeout(150_000);
  await sizeViewport(page, harness, 1600, 900);
  const { repo } = await addSweepProject(harness, false);
  fs.mkdirSync(path.join(repo, '.codex', 'environments'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.codex', 'environments', 'environment.toml'),
    'version = 1\nname = "demo"\n[[actions]]\nname = "Say hi"\ncommand = "echo sweep-$((40+2))"\n',
  );
  await stand(harness, { 'app:installed': { finder: true, vscode: true }, 'shell:openIn': null, 'shell:openPath': '' });

  const primary = page.locator('[data-split-target="primary"] .thread-view');
  const secondary = page.getByRole('region', { name: 'Secondary pane', exact: true });
  await chat(page, 'first chat');
  const first = (await primary.getAttribute('data-thread-id'))!;
  await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
  await chat(page, 'second chat');
  await expect(primary).not.toHaveAttribute('data-thread-id', first);

  // the row's menu, of the chat that is not on screen
  const openIn = async (item: string) => {
    const row = page.getByRole('complementary').locator(`[data-sidebar-chat="${first}"]`).first();
    await row.hover();
    await row.getByRole('button', { name: 'More options', exact: true }).click();
    await press(page, 'Open in');
    await press(page, item);
  };
  await openIn('Split view');
  await expect(secondary.locator('.thread-view')).toHaveAttribute('data-thread-id', first);
  await expect(secondary.getByText('first chat', { exact: true }).first()).toBeVisible();

  const [window] = await Promise.all([harness.app.waitForEvent('window'), openIn('New window')]);
  await expect(window.locator('.thread-view')).toHaveAttribute('data-thread-id', first);
  await window.close();

  await openIn('VS Code');
  await expect.poll(async () => (await sent(harness, 'shell:openIn')).map((a) => a[0])).toEqual(['vscode']);
  await openIn(FILES);
  await expect.poll(async () => (await sent(harness, 'shell:openPath')).length).toBe(1);

  // the title bar's menu, of the chat with the focus
  const chatActions = async (menu: 'Open in' | 'Actions', item: string) => {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await press(page, menu);
    await press(page, item);
  };
  await chatActions('Open in', 'VS Code');
  await expect.poll(async () => (await sent(harness, 'shell:openIn')).length).toBe(2);
  await chatActions('Open in', FILES);
  await expect.poll(async () => (await sent(harness, 'shell:openPath')).length).toBe(2);
  await chatActions('Actions', 'Say hi');
  await expect(page.locator('.xterm-rows').filter({ visible: true })).toContainText('sweep-42', { timeout: 30_000 });
});
