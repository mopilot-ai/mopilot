// Bug bash: every control of the Changes pane is pressed, and its result is read where it lands (git, disk, clipboard).
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, auditSizes, chat, git, LONG, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

test('sweep: changes head, file rows, discard, commit and history', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const { repo } = await addSweepProject(harness);
  await chat(page);
  await sendAppCommand(harness, 'toggle-changes');
  const pane = page.locator('.changes-pane');
  await expect(pane).toBeVisible();
  const step = (s: string) => console.log(`STEP ${s}`);
  const head = (rel: string) => pane.locator(`.cp-file-head[aria-label="${rel}"]`);
  const clipboard = () => harness.app.evaluate(({ clipboard }) => clipboard.readText());
  const item = (name: string | RegExp) => page.getByRole('menuitem', { name }).or(page.getByRole('menuitemcheckbox', { name })).first();

  step('scope menu');
  await pane.locator('.cp-scope').click();
  console.log('MENU scope:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
  await page.getByText('Uncommitted changes', { exact: true }).last().click();
  await expect(head('src/main.ts')).toBeVisible();
  await expect(head('gone.txt')).toBeVisible();
  await expect(head('blob.bin')).toBeVisible();
  await auditSizes(page, '.side-pane', 'changes');

  step('fold, keys, viewed');
  await head('src/main.ts').click();
  await expect(head('src/main.ts')).toHaveAttribute('aria-expanded', 'false');
  await head('src/main.ts').press('Enter');
  await expect(head('src/main.ts')).toHaveAttribute('aria-expanded', 'true');
  await head('src/main.ts').press(' ');
  await expect(head('src/main.ts')).toHaveAttribute('aria-expanded', 'false');
  await head('src/main.ts').click();
  const viewed = head('src/main.ts').getByRole('checkbox', { name: 'Viewed src/main.ts' });
  await viewed.check();
  await expect(head('src/main.ts')).toHaveAttribute('aria-expanded', 'false');
  await viewed.press(' ');
  await expect(viewed).not.toBeChecked();
  await expect(head('src/main.ts')).toHaveAttribute('aria-expanded', 'true');

  step('collapse all, wrap, mode, files list, filter, jump, refresh');
  await pane.getByRole('button', { name: /^Collapse all/ }).click();
  await expect(head('gone.txt')).toHaveAttribute('aria-expanded', 'false');
  await pane.getByRole('button', { name: /^Expand all/ }).click();
  await expect(head('gone.txt')).toHaveAttribute('aria-expanded', 'true');
  const wrap = pane.getByRole('button', { name: 'Word wrap', exact: true });
  await wrap.click();
  await expect(wrap).toHaveAttribute('aria-pressed', 'true');
  await expect(pane.locator('.cp-diffs')).toHaveClass(/wrap/);
  await pane.getByText('Split', { exact: true }).click();
  await auditSizes(page, '.side-pane', 'changes split');
  await pane.getByText('Unified', { exact: true }).click();
  const files = pane.locator('.cp-files');
  const toggleFiles = pane.locator('.cp-head button[aria-pressed]').last();
  await toggleFiles.click();
  await expect(files).toBeHidden();
  await expect(toggleFiles).toHaveAccessibleName('Show files');
  await toggleFiles.click();
  await expect(files).toBeVisible();
  const filter = files.getByPlaceholder('Filter files...');
  await filter.fill('spaces');
  await expect(pane.locator('.cp-file-head')).toHaveCount(1);
  await filter.fill('zzzz-nothing');
  await expect(pane.locator('.cp-file-head')).toHaveCount(0);
  await expect(pane.locator('.cp-diffs')).toContainText('No files match');
  await filter.press('Escape');
  await expect(filter).toHaveValue('');
  await pane.getByRole('button', { name: 'Jump to file', exact: true }).click();
  await item(/main\.ts/).click();
  await pane.getByRole('button', { name: 'Refresh', exact: true }).click();
  fs.writeFileSync(path.join(repo, 'later.txt'), 'later\n');
  await pane.getByRole('button', { name: 'Refresh', exact: true }).dblclick();
  await expect(head('later.txt')).toBeVisible();

  step('options: copy diff, whitespace, tests');
  const options = pane.getByRole('button', { name: 'Changes options', exact: true });
  await options.click();
  await item('Copy diff').click();
  await expect.poll(clipboard).toContain('export const b = 3;');
  await options.click();
  await item('Hide test files').click();
  await expect(pane.locator('.cp-hidden-tests')).toContainText('1 test file hidden');
  await pane.locator('.cp-hidden-tests').getByRole('button', { name: 'Show' }).click();
  await expect(pane.locator('.cp-file-head', { hasText: LONG })).toBeVisible();
  await options.click();
  await item('Hide test files').click();
  await options.click();
  await item('Hide whitespace changes').click();
  await options.click();
  await item('Hide whitespace changes').click();

  step('file menu');
  const actions = (rel: string) =>
    head(rel)
      .getByRole('button', { name: /File actions|actions/i })
      .last();
  await actions('src/main.ts').click();
  console.log('MENU file:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
  await item('Attach as context').click();
  await expect(page.locator('.composer-footer, .composer').first()).toContainText('main.ts');
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (answer ? d.accept() : d.dismiss());
  });
  await actions('src/main.ts').click();
  await item('Discard changes').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(fs.readFileSync(path.join(repo, 'src/main.ts'), 'utf8')).toContain('b = 3');
  answer = true;
  await actions('src/main.ts').click();
  await item('Discard changes').click();
  await expect.poll(() => fs.readFileSync(path.join(repo, 'src/main.ts'), 'utf8')).toContain('b = 2');
  await expect(head('src/main.ts')).toHaveCount(0);
  await actions('gone.txt').click();
  await item('Discard changes').click();
  await expect.poll(() => fs.existsSync(path.join(repo, 'gone.txt'))).toBe(true);

  step('commit with a file unticked');
  await files.locator('.cp-file-line', { hasText: 'later.txt' }).getByRole('checkbox').uncheck();
  const commitBox = files.locator('.cp-commit');
  console.log('FOOTER:', (await commitBox.innerText()).replace(/\n/g, ' / '));
  await commitBox.locator('input.text-input').fill('sweep commit');
  await commitBox.locator('input.text-input').press('Enter');
  await expect.poll(() => git(repo, 'log', '-1', '--format=%s')).toBe('sweep commit');
  expect(git(repo, 'status', '--porcelain')).toContain('later.txt');
  await auditSizes(page, '.side-pane', 'changes after commit');

  step('history and one commit');
  await pane.locator('.cp-scope').click();
  console.log('MENU scope 2:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);

  step('discard all');
  answer = false;
  await options.click();
  await item('Discard all changes').click();
  expect(fs.existsSync(path.join(repo, 'later.txt'))).toBe(true);
  answer = true;
  await options.click();
  await item('Discard all changes').click();
  await expect.poll(() => git(repo, 'status', '--porcelain')).toBe('');
  await expect(pane.locator('.empty-state')).toContainText('No changes');
  console.log('ASKED:', asked.join(' || '));
  console.log('FOOTER empty:', (await files.innerText()).replace(/\n/g, ' / ').slice(0, 200));
  await auditSizes(page, '.side-pane', 'changes empty');

  step('dark');
  await harness.app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = 'dark'));
  await auditSizes(page, '.side-pane', 'changes dark');
  expect.soft(errors).toEqual([]);
});
