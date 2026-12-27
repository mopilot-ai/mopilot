// Bug bash: the file tree, search, tabs, editing and each kind of preview, checked on disk.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, auditSizes, chat, LONG, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpH8gAAAABJRU5ErkJggg==';

test('sweep: file tree, search, edit, save, close, previews', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const { repo } = await addSweepProject(harness, false);
  const at = (name: string) => path.join(repo, name);
  fs.writeFileSync(at('note.txt'), 'first line\nsecond line\n');
  fs.writeFileSync(at('dot.png'), Buffer.from(PNG, 'base64'));
  fs.writeFileSync(at('page.html'), '<h1>hello page</h1>');
  fs.writeFileSync(at('table.csv'), 'name,count\napple,3\n');
  fs.writeFileSync(at('blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 0, 9]));
  fs.writeFileSync(at('broken.pdf'), 'not a pdf at all');
  fs.writeFileSync(at('broken.png'), 'not a picture');
  fs.writeFileSync(at('broken.docx'), 'not a document');
  fs.writeFileSync(at('broken.mp4'), 'not a video');
  fs.writeFileSync(at('data.json'), '{"a":1}\n');
  fs.writeFileSync(at('empty.txt'), '');
  fs.writeFileSync(at(LONG), 'export {};\n');
  await chat(page);
  await sendAppCommand(harness, 'toggle-files');
  const ws = page.locator('.files-workspace');
  await expect(ws).toBeVisible();
  const step = (s: string) => console.log(`STEP ${s}`);
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (answer ? d.accept() : d.dismiss());
  });
  const filter = ws.getByRole('textbox', { name: 'Filter files' });
  const openFile = async (name: string) => {
    if (!(await filter.isVisible())) await ws.getByRole('button', { name: 'Show file tree' }).click();
    await filter.fill(name, { timeout: 15_000 });
    await ws.locator('.file-node', { hasText: name }).first().click({ timeout: 15_000 });
    // a narrow pane hides the tree once a file opens
    if (await filter.isVisible()) await filter.fill('');
  };
  await auditSizes(page, '.side-pane', 'files tree');

  // a step that stalls names itself, with what the workspace shows, well inside the test's limit
  page.setDefaultTimeout(20_000);
  page.on('close', () => console.log('NOTE page closed'));

  step('tree folders by mouse and keys');
  const folder = ws.locator('.file-node', { hasText: 'src' }).first();
  await folder.click();
  await expect(ws.locator('.file-node', { hasText: 'main.ts' })).toBeVisible();
  await folder.press('Enter');
  await expect(ws.locator('.file-node', { hasText: 'main.ts' })).toHaveCount(0);
  // the menu of its path; a folder has no contents to copy
  await folder.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Copy path', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy file contents' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);

  step('search');
  await filter.fill('zzzz-nothing');
  console.log('EMPTY search:', (await ws.innerText()).replace(/\n/g, ' / ').slice(0, 160));
  await filter.fill('?second');
  await expect(ws.locator('.files-text-file, .file-node', { hasText: 'note.txt' }).first()).toBeVisible();
  await filter.press('Escape');
  await expect(filter).toHaveValue('');
  await page.waitForTimeout(500);
  await expect(ws.locator('.file-node', { hasText: 'note.txt' }).first()).toBeVisible();

  step('edit and save');
  await openFile('note.txt');
  const editor = ws.locator('.cm-content');
  await expect(editor).toContainText('second line');
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('typed ');
  await expect(ws.getByText('Unsaved changes', { exact: true }).first()).toBeVisible();
  expect(fs.readFileSync(at('note.txt'), 'utf8')).not.toContain('typed');
  await auditSizes(page, '.side-pane', 'files editing');
  answer = false;
  await ws.getByRole('button', { name: 'Close note.txt' }).click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(editor).toContainText('typed');
  await editor.click();
  await page.keyboard.press('Control+s');
  await expect.poll(() => fs.readFileSync(at('note.txt'), 'utf8')).toContain('typed');

  step('closing the side pane and switching keeps a draft');
  await editor.click();
  await page.keyboard.type('kept ');
  await sendAppCommand(harness, 'toggle-files');
  await sendAppCommand(harness, 'toggle-files');
  await expect(page.locator('.files-workspace .cm-content')).toContainText('kept');

  step('changed on disk while unsaved');
  fs.writeFileSync(at('note.txt'), 'someone else\n');
  await page.waitForTimeout(3000);
  answer = false;
  await ws.locator('.cm-content').click();
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(1500);
  console.log(
    'AFTER outside write, asked:',
    asked.slice(1).join(' || '),
    '| disk:',
    JSON.stringify(fs.readFileSync(at('note.txt'), 'utf8')),
  );
  expect(fs.readFileSync(at('note.txt'), 'utf8')).toBe('someone else\n');
  console.log('CONFLICT shows:', (await ws.locator('.files-main').innerText()).replace(/\n/g, ' / ').slice(0, 300));
  answer = true;
  await ws.getByRole('button', { name: 'Close note.txt' }).click();

  for (const name of [
    'dot.png',
    'page.html',
    'table.csv',
    'blob.bin',
    'broken.pdf',
    'broken.png',
    'broken.docx',
    'broken.mp4',
    'data.json',
    'empty.txt',
    'README.md',
    LONG,
  ]) {
    step(`preview ${name}`);
    await openFile(name).catch(async (e: Error) => {
      console.log(
        'STUCK',
        name,
        e.message.split('\n').slice(0, 6).join(' / '),
        '| SHOWS',
        (await ws.innerText()).replace(/\n/g, ' / ').slice(-600),
      );
      throw e;
    });
    await page.waitForTimeout(800);
    const main = ws.locator('.files-main');
    const buttons = await main
      .locator('button:visible')
      .evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') || x.textContent?.trim()));
    console.log(`PREVIEW ${name}:`, (await main.innerText()).replace(/\n/g, ' / ').slice(0, 200), '| BUTTONS', buttons.join(', '));
    if (name === 'blob.bin' || name === LONG) await auditSizes(page, '.side-pane', `preview ${name.slice(0, 20)}`);
  }

  step('narrow: the tree takes the file’s place, and picking a file brings it back');
  const show = ws.getByRole('button', { name: 'Show file tree' });
  await show.click();
  await expect(filter).toBeVisible();
  await openFile(LONG);
  await expect(show).toBeVisible();

  step('full view: tree beside the file, moved and hidden');
  await page.getByRole('button', { name: 'Enter full view' }).click();
  if (await show.isVisible()) await show.click();
  await ws.getByRole('button', { name: /Move file tree to the/ }).click();
  await expect(ws).toHaveClass(/tree-right/);
  await ws.getByRole('button', { name: 'Hide file tree' }).click();
  await expect(filter).toHaveCount(0);
  await auditSizes(page, '.side-pane', 'many tabs');
  await show.click();
  await expect(filter).toBeVisible();
  await page.getByRole('button', { name: 'Exit full view' }).click();

  step('deleted on disk while open');
  await openFile('data.json');
  fs.rmSync(at('data.json'));
  await page.waitForTimeout(3000);
  console.log('DELETED shows:', (await ws.locator('.files-main').innerText()).replace(/\n/g, ' / ').slice(0, 200));
  expect.soft(errors).toEqual([]);
});
