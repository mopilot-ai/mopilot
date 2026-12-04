// The Last Turn diff keeps its syntax colors while a later reply streams: no frame blanks the code being read or annotated.
// e2e-covers: src/components/diff/DiffView.tsx src/components/panels/DiffPanel.tsx src/lib/turnDiff.ts
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sidebar = (page: Page) => page.getByRole('complementary');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, encoding: 'utf8' });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** A git repo with one commit under HOME, returned by the folder picker, and added as a project. */
async function addRepo(page: Page, h: Harness) {
  const repo = path.join(h.dir, 'home', 'work', 'repo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'demo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(page).locator('.project-row', { hasText: 'repo' })).toBeVisible();
}

test.use({ harnesses: 'codex' });

test('the Last Turn diff keeps its colors while a later reply streams', async ({ page, harness }) => {
  await addRepo(page, harness);
  await send(page, 'EDITFILE.ts please');
  await page
    .locator('.approval-card')
    .getByRole('button', { name: /Allow once/ })
    .click();
  await expect(transcript(page).getByText('fake-codex: EDITFILE.ts please [edit: written]', { exact: true })).toBeVisible();

  await transcript(page).locator('.edited-card').getByRole('button', { name: 'View changes', exact: true }).click();
  const pane = page.locator('.changes-pane');
  await expect(pane.locator('.cp-scope')).toContainText('Last Turn');
  const colored = pane.locator('.cp-diffs span[style*="color"]');
  await expect(colored.first()).toBeVisible();
  const before = await colored.count();

  // count every colored run the pane takes away from here on: a blink drops them and draws them again
  await page.evaluate(() => {
    const w = window as unknown as { __droppedColors: number };
    w.__droppedColors = 0;
    const isColored = (n: Node) => n instanceof HTMLElement && /color/.test(n.getAttribute('style') ?? '');
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.removedNodes)
          if (isColored(n) || (n instanceof HTMLElement && n.querySelector('span[style*="color"]'))) w.__droppedColors++;
    }).observe(document.querySelector('.changes-pane .cp-diffs')!, { childList: true, subtree: true });
  });

  // a long reply streams in many small frames (the fake sends eight characters per delta)
  const long = `stream ${'steady colors '.repeat(40)}`.trim();
  await send(page, long);
  await expect(transcript(page).getByText(`fake-codex: ${long}`, { exact: true })).toBeVisible();

  await page.screenshot({ path: test.info().outputPath('changes-after-stream.png') });
  expect(await page.evaluate(() => (window as unknown as { __droppedColors: number }).__droppedColors)).toBe(0);
  await expect(colored).toHaveCount(before);
  await expect(pane.locator('.cp-diffs')).toContainText("export const hello = 'world';");
});
