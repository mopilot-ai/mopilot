// Bug bash: the Changes and Files controls no earlier sweep pressed. A step that fails logs FAIL and the next runs.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { addSweepProject, chat, git } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

test('sweep: changes rows, the scope picker, and the file view’s buttons', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    console.log(`STEP ${name}`);
    await run().catch(async (e: Error) => {
      console.log(`FAIL ${name}: ${e.message.split('\n').slice(0, 6).join(' / ')}`);
      failed.push(name);
      // Escape only while a menu is up: with none it would close the side pane
      await expect
        .poll(async () => {
          const up = await page.locator('.menu').count();
          if (up) await page.keyboard.press('Escape');
          return up;
        })
        .toBe(0);
    });
  };
  const { repo } = await addSweepProject(harness);
  // more commits than one page of the picker, so it offers the older ones
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'the oldest empty one');
  for (const n of Array.from({ length: 60 }, (_, i) => i)) git(repo, 'commit', '-q', '--allow-empty', '-m', `filler ${n}`);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'second commit about pelicans');
  fs.writeFileSync(path.join(repo, 'src', 'main.ts'), 'export const a = 1;\nexport const b = 4;\n');
  fs.writeFileSync(path.join(repo, 'note.txt'), 'first line\n');
  await harness.app.evaluate(({ shell }) => {
    const out: string[] = [];
    (globalThis as any).__left = out;
    shell.showItemInFolder = (file: string) => void out.push(`reveal ${file}`);
    shell.openPath = async (file: string) => (out.push(`open ${file}`), '');
  });
  const left = async () =>
    [
      ...(await openedExternal(harness)).map((url) => `external ${url}`),
      ...(await harness.app.evaluate(() => (globalThis as any).__left as string[])),
    ].join('\n');
  const clipboard = () => harness.app.evaluate(({ clipboard }) => clipboard.readText());
  page.setDefaultTimeout(12_000);
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (answer ? d.accept() : d.dismiss());
  });
  await chat(page);
  const item = (name: string | RegExp) =>
    page
      .getByRole('menuitem', { name })
      .or(page.getByRole('menuitemcheckbox', { name }))
      .or(page.getByRole('menuitemradio', { name }))
      .first();

  await sendAppCommand(harness, 'toggle-changes');
  const pane = page.locator('.changes-pane');
  const head = (rel: string) => pane.locator(`.cp-file-head[aria-label="${rel}"]`);
  await expect(pane).toBeVisible();
  await step('open a changed file, copy its path, reveal it', async () => {
    await head('src/main.ts')
      .getByRole('button', { name: /^Open in / })
      .click();
    await expect.poll(left).toContain('main.ts');
    const actions = head('src/main.ts')
      .getByRole('button', { name: /actions/i })
      .last();
    await actions.click();
    await item(/^Copy path/).click();
    await expect.poll(clipboard).toContain('main.ts');
    await actions.click();
    await item(/^(Reveal in Finder|Show in (Explorer|folder))$/).click();
    await expect.poll(left).toContain(`reveal ${path.join(repo, 'src', 'main.ts')}`);
  });
  await step('a row of the file list brings its diff into view', async () => {
    await pane.locator('.cp-files .cp-file-row[title="note.txt"]').click();
    await expect(head('note.txt')).toBeInViewport();
  });
  await step('the commit and branch pickers search', async () => {
    await pane.locator('.cp-scope').click();
    await item('Commits').click();
    const search = page.getByRole('combobox', { name: 'Search commits by message or id' });
    const commits = page.getByRole('listbox', { name: 'Commits' });
    await expect(commits).not.toContainText('the oldest empty one');
    await commits.getByRole('option', { name: 'Show older commits' }).click();
    await expect(commits).toContainText('the oldest empty one');
    await search.fill('pelicans');
    const options = page.getByRole('listbox', { name: 'Commits' }).getByRole('option');
    await expect(options).toHaveCount(1);
    await search.press('Enter');
    await expect(head('new file with spaces.txt')).toBeVisible();
    await pane.locator('.cp-scope').click();
    await item('Compare with…').click();
    const branches = page.getByRole('combobox', { name: 'Search branches' });
    await branches.fill('zzzz-nothing');
    await expect(page.getByRole('listbox', { name: 'Branches' }).getByRole('option')).toHaveCount(0);
    await branches.fill('origin/main');
    await branches.press('Enter');
    await expect(pane.locator('.cp-scope')).toContainText('origin/main');
    await expect(head('new file with spaces.txt')).toBeVisible();
  });

  await sendAppCommand(harness, 'toggle-files');
  const ws = page.locator('.files-workspace');
  const filter = ws.getByRole('textbox', { name: 'Filter files' });
  const openFile = async (name: string) => {
    if (!(await filter.isVisible())) await ws.getByRole('button', { name: 'Show file tree' }).click();
    await filter.fill(name);
    await ws.locator('.file-node', { hasText: name }).first().click();
  };
  const disk = () => fs.readFileSync(path.join(repo, 'note.txt'), 'utf8');
  const edit = async (text: string) => {
    await ws.locator('.cm-content').click();
    await page.keyboard.press('Control+Home');
    await page.keyboard.type(text);
  };
  await step('Discard asks, then drops the draft; Save writes it', async () => {
    await openFile('note.txt');
    await edit('dropped ');
    answer = false;
    await ws.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect.poll(() => asked.length).toBe(1);
    await expect(ws.locator('.cm-content')).toContainText('dropped');
    answer = true;
    await ws.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(ws.locator('.cm-content')).not.toContainText('dropped');
    await edit('saved ');
    await ws.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(disk).toContain('saved first line');
  });
  await step('changed on disk: Keep my edits, then Reload', async () => {
    const change = async (mine: string, theirs: string) => {
      await edit(mine);
      fs.writeFileSync(path.join(repo, 'note.txt'), theirs);
      await ws.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(ws).toContainText('This file changed since you started editing it.');
    };
    answer = false;
    await change('mine ', 'theirs\n');
    await ws.getByRole('button', { name: 'Keep my edits' }).click();
    await expect(ws.locator('.cm-content')).toContainText('mine');
    await ws.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(disk).toContain('mine');
    await change('again ', 'theirs again\n');
    // dropping the draft asks first
    const before = asked.length;
    answer = true;
    await ws.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect.poll(() => asked.length).toBe(before + 1);
    await expect(ws.locator('.cm-content')).toContainText('theirs again');
    await expect(ws.locator('.cm-content')).not.toContainText('again mine');
  });
  await step('open-file tabs switch, close and middle-click', async () => {
    await openFile('README.md');
    const tabs = ws.getByRole('tablist', { name: 'Open files' }).getByRole('tab');
    await expect(tabs).toHaveCount(2);
    await tabs.filter({ hasText: 'note.txt' }).click();
    await expect(tabs.filter({ hasText: 'note.txt' })).toHaveAttribute('aria-selected', 'true');
    await ws.getByRole('button', { name: 'Close note.txt' }).click();
    await expect(tabs).toHaveCount(1);
    await tabs.first().click({ button: 'middle' });
    await expect(tabs).toHaveCount(0);
  });
  expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
});
