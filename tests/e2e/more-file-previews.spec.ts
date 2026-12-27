// Notebooks, books, databases and converted documents open from a reply link and from the tree; a PDF pinches larger.
// e2e-covers: src/components/panels/previewViews.ts src/components/panels/FileNotebookPreview.tsx
// e2e-covers: src/components/panels/FileDatabasePreview.tsx src/components/panels/FileBookPreview.tsx
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { test, expect, sendAppCommand } from './fixtures/app';
import { writeMorePreviewFiles, writePreviewFiles } from '../fixtures/previewFiles';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const SQLITE = '/usr/bin/sqlite3';

test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

test('the Files pane reads notebooks, books, sheets and databases, and pinches a PDF', async ({ page, harness }) => {
  test.setTimeout(150_000);
  const folder = path.join(harness.dir, 'home', 'more-previews');
  await writePreviewFiles(folder);
  await writeMorePreviewFiles(folder);
  const database = fs.existsSync(SQLITE);
  const sql = (statement: string) => execFileSync(SQLITE, [path.join(folder, 'data.db'), statement]);
  if (database)
    sql(
      "CREATE TABLE users(id INTEGER PRIMARY KEY, email TEXT, avatar BLOB, deleted_at TEXT); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<250) INSERT INTO users SELECT i, 'user'||i||'@example.com', CASE WHEN i%2 THEN zeroblob(2048) END, NULL FROM n",
    );
  const mac = process.platform === 'darwin';
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, folder);
  await page.getByRole('complementary').getByRole('button', { name: 'Add a project folder' }).click();
  const names = ['analysis.ipynb', 'story.epub', 'budget.ods', 'letter.rtf', 'data.db', 'document.pdf'];
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill(names.map((name) => `[${name}](${pathToFileURL(path.join(folder, name)).href})`).join('\n\n'));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const reply = page.locator('.assistant-message');
  await expect(reply.getByRole('link', { name: 'document.pdf', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  const open = (name: string) => reply.getByRole('link', { name, exact: true }).click();
  const view = page.locator('.file-view').filter({ visible: true });
  const plot = view.getByRole('img', { name: 'Output picture' });

  await open('analysis.ipynb');
  await expect(view.getByRole('heading', { name: 'Load the data' })).toBeVisible();
  await expect(view.locator('.safe-html td').first()).toHaveText('Jan');
  await expect.poll(() => plot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(160);
  await expect(view.locator('.nb-text.error')).toHaveText("KeyError: 'region'");
  await shootBoth(page, harness.app, 'preview-notebook');
  await view.getByRole('button', { name: 'View source', exact: true }).click();
  await expect(view.locator('.cm-content')).toContainText('nbformat');
  await view.getByRole('button', { name: 'View rendered', exact: true }).click();
  await expect(view.locator('.nb-preview')).toBeVisible();

  await open('story.epub');
  await expect(view.getByRole('heading', { name: 'The first chapter' })).toBeVisible();
  await expect(view.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
  await view.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(view.getByRole('heading', { name: 'The second chapter' })).toBeVisible();
  await shootBoth(page, harness.app, 'preview-book');

  await open('budget.ods');
  await expect(view.getByRole('cell', { name: 'OpenDocument cell' })).toBeVisible();

  // textutil is part of macOS
  if (mac) {
    await open('letter.rtf');
    await expect(view.getByText('Text preview. Pictures and page layout may differ.')).toBeVisible();
    await expect(view.frameLocator('iframe').getByText('Rich text letter', { exact: false })).toBeVisible();
    await shootBoth(page, harness.app, 'preview-rtf');
  }

  if (database) {
    await open('data.db');
    await expect(view.getByText('Rows 1–100 of 250', { exact: true })).toBeVisible();
    await expect(view.getByRole('cell', { name: 'BLOB (2048 bytes)' }).first()).toBeVisible();
    await view.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(view.getByText('Rows 101–200 of 250', { exact: true })).toBeVisible();
    sql("INSERT INTO users(email) VALUES ('late@example.com')");
    await view.getByRole('button', { name: 'Refresh preview', exact: true }).click();
    await expect(view.getByText('Rows 101–200 of 251', { exact: true })).toBeVisible();
    await shootBoth(page, harness.app, 'preview-database');
  }

  await open('document.pdf');
  const scroll = view.locator('.pdf-page-scroll');
  await expect(scroll.locator('canvas')).toBeVisible();
  const width = () => scroll.locator('canvas').evaluate((el) => el.getBoundingClientRect().width);
  const fitted = await width();
  await scroll.hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -60);
  await page.keyboard.up('Control');
  await expect.poll(width).toBeGreaterThan(fitted * 1.5);
  await shootBoth(page, harness.app, 'preview-pdf-pinched');

  // a narrow window: the notebook still reads
  await page.setViewportSize({ width: 900, height: 682 });
  await open('analysis.ipynb');
  await expect(view.getByRole('heading', { name: 'Load the data' })).toBeVisible();
  await shootBoth(page, harness.app, 'preview-notebook-narrow');
  await page.setViewportSize({ width: 1280, height: 800 });

  // from the tree
  await sendAppCommand(harness, 'toggle-files');
  const tree = page.locator('.files-tree').filter({ visible: true });
  const pick = async (name: string) => {
    // a narrow pane hides the tree once a file opens
    if (!(await tree.isVisible())) await page.getByRole('button', { name: 'Show file tree' }).filter({ visible: true }).click();
    await tree.locator('.file-node', { hasText: name }).click();
  };
  await pick('analysis.ipynb');
  await expect(view.locator('.nb-preview')).toBeVisible();
  await pick('story.epub');
  await expect(view.getByRole('combobox', { name: 'Chapter' })).toBeVisible();
  await pick('budget.ods');
  await expect(view.getByRole('cell', { name: 'OpenDocument cell' })).toBeVisible();
  if (database) {
    await pick('data.db');
    await expect(view.getByRole('combobox', { name: 'Table' })).toBeVisible();
  }
  if (mac) {
    await pick('letter.rtf');
    await expect(view.getByText('Text preview. Pictures and page layout may differ.')).toBeVisible();
  }
});
