// Projects and chats in the sidebar: an emoji and a colour on two projects that stay after a restart, a file dropped on another chat's row beside its draft, and a machine unticked while a chat of it asks for approval, then Show all.
// e2e-covers: src/components/sidebar/ProjectMark.tsx src/components/sidebar/useRowFileDrop.ts src/lib/handedFiles.ts src/components/sidebar/HiddenMachines.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { NO_HOST_HERE } from './fixtures/fakeSsh';
import { standaloneNewChat, toggleActivityView } from './fixtures/sidebar';

// its paired machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE): with a machine there is a list to untick
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-projects-e2e-')));
const FAKE_SSH = path.join(__dirname, 'fixtures/fake-ssh');
const MACHINE = {
  id: 'ssh:me@box',
  name: 'box',
  address: 'me@box',
  socketPath: '/h/host.sock',
  capabilities: { shell: true },
  harnesses: [],
  get lastHeartbeat() {
    return Date.now();
  },
  setup: '',
};
const DROPPED = path.join(ROOT, 'dropped-notes.txt');
fs.writeFileSync(DROPPED, 'notes\n');
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

test.use({
  harnesses: 'codex',
  shellPath: [FAKE_SSH],
  env: { MOPILOT_HOST_DEV: '1', FAKE_HOST_ROOT: ROOT, PATH: `${FAKE_SSH}:${process.env.PATH}` },
  seed: {
    // pinned, so both headings show before either has a chat
    uiState: { prefs: { ...SYSTEM_THEME.prefs, pinnedProjects: ['alpha', 'beta'] } },
    userData: { 'host-registry.json': { version: 1, hosts: [MACHINE] } },
    files: ({ home, userData }) => {
      for (const name of ['alpha', 'beta']) fs.mkdirSync(path.join(home, 'work', name), { recursive: true });
      fs.writeFileSync(
        path.join(userData, 'projects.json'),
        JSON.stringify({
          schemaVersion: 1,
          projects: ['alpha', 'beta'].map((name) => ({ id: name, name, path: path.join(home, 'work', name), source: 'sage' })),
        }),
      );
    },
  },
});
test.setTimeout(300_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const heading = (page: Page, name: string) => page.locator('.project-row').filter({ has: page.getByText(name, { exact: true }) });
const rows = (page: Page) => page.locator('.thread-sidebar [data-sidebar-chat]');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function markProject(page: Page, name: string, set: (panel: Locator) => Promise<unknown>) {
  await heading(page, name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Icon and color' }).click();
  const panel = page.getByRole('dialog', { name: 'Icon and color' });
  await set(panel);
  await page.keyboard.press('Escape');
}

/** A file dragged from the file manager, as Chromium sends it: it has a real path on disk. */
async function dragFile(page: Page, target: Locator, file: string) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, data: { items: [], files: [file], dragOperationsMask: 1 } };
  for (const type of ['dragEnter', 'dragOver'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...at });
  return () => cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at });
}

async function untickThisMac(page: Page) {
  await page.getByRole('button', { name: 'Project sidebar options' }).click();
  await page.getByRole('menuitem', { name: 'Show machines' }).click();
  await page
    .getByRole('menuitemcheckbox', { name: 'This Mac' })
    .or(page.getByRole('menuitem', { name: 'This Mac' }))
    .click();
  await page.keyboard.press('Escape');
}

test('marks stay after a restart, a dropped file joins a draft, and an unticked machine comes back with Show all', async ({ harness }) => {
  let page = harness.page;
  await expect(heading(page, 'alpha')).toBeVisible({ timeout: 45_000 });
  // typed, not filled: the field has the keyboard as soon as the panel shows
  await markProject(page, 'alpha', async (panel) => {
    await expect(panel.getByRole('textbox', { name: 'Emoji' })).toBeFocused();
    await page.keyboard.insertText('\u{1F680}');
  });
  await markProject(page, 'beta', (panel) => panel.getByRole('radio', { name: 'Blue' }).click());
  await expect(heading(page, 'alpha').locator('.project-mark')).toHaveText('\u{1F680}');
  await expect(heading(page, 'beta').locator('.project-mark')).toHaveText('B');
  await shootBoth(page, harness.app, 'project-marks');

  await harness.relaunch();
  page = harness.page;
  await expect(heading(page, 'alpha').locator('.project-mark')).toHaveText('\u{1F680}', { timeout: 60_000 });
  await expect(heading(page, 'beta').locator('.project-mark')).toHaveText('B');
  await page.getByRole('button', { name: /^(Change project|Work in a project)/ }).click();
  await expect(page.locator('.project-menu .project-mark')).toHaveCount(2);
  await shootBoth(page, harness.app, 'project-picker');
  await page.keyboard.press('Escape');

  await send(page, 'Say hello to the sidebar');
  await expect(rows(page).first()).toBeVisible({ timeout: 45_000 });
  const first = (await rows(page).first().getAttribute('data-sidebar-chat'))!;
  await composer(page).fill('keep this draft');
  await standaloneNewChat(page).click();
  await send(page, 'APPROVECMD tidy the build folder');
  await expect(page.locator('.approval-card')).toBeVisible({ timeout: 45_000 });

  const row = page.locator(`.thread-sidebar [data-sidebar-chat="${first}"]`).first();
  const drop = await dragFile(page, row, DROPPED);
  await expect(row).toHaveClass(/drag-files/);
  await shootBoth(page, harness.app, 'row-takes-files');
  await drop();
  await expect(composer(page)).toContainText('keep this draft');
  await expect(page.locator('.composer .attachment')).toContainText('dropped-notes');

  await standaloneNewChat(page).click();
  await untickThisMac(page);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.hidden-machines-note').first()).toBeVisible();
  // the menu's button shows that something is left out with neither the pointer nor the focus on it
  await composer(page).click();
  await expect(page.locator('.side-label-actions').first()).toHaveCSS('opacity', '1');
  await shootBoth(page, harness.app, 'machines-hidden');
  await toggleActivityView(page);
  await expect(page.locator('.priority-card[data-attention="approval"]')).toBeVisible();
  await toggleActivityView(page);
  await page.locator('.hidden-machines-note').first().getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator(`.thread-sidebar [data-sidebar-chat="${first}"]`).first()).toBeVisible();
});
