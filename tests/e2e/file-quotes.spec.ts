// Point at files from the chat and back: quote lines of an open file, drag a tree row into the message box, rest on a link to a local image.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

test('quote lines into a chat and open them again, drag a file in, preview an image link', async ({ page, harness }) => {
  const folder = path.join(harness.dir, 'home', 'quotes');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'store.ts'), 'const one = 1;\nconst two = 2;\nconst three = 3;\nconst four = 4;\n');
  fs.writeFileSync(path.join(folder, 'read me.md'), '# notes\n');
  const picture = path.join(folder, 'shot.svg');
  fs.writeFileSync(
    picture,
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#f5b66b"/></svg>',
  );
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, folder);
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await expect(composer).toBeVisible();
  await page.getByRole('complementary').getByRole('button', { name: 'Add a project folder' }).click();
  await page.getByRole('complementary').locator('.project-row', { hasText: 'quotes' }).click();
  await composer.fill(`[The picture](${pathToFileURL(picture).href})`);
  await send.click();
  const link = page.locator('.assistant-message').getByRole('link', { name: 'The picture' });
  await expect(link).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  await harness.app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Toggle Navigation Panel') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  const pane = page.locator('.pane-tab-body:visible');
  await pane.locator('.file-node', { hasText: 'store.ts' }).click();
  const lines = pane.locator('.file-editor .cm-line');
  await lines.nth(1).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  const add = page.getByRole('button', { name: 'Add to chat', exact: true });
  await expect(add).toBeVisible();
  await shootBoth(page, harness.app, 'quote-selection');
  await add.click();
  const chip = page.locator('.composer .quote-chip');
  await expect(chip).toHaveText('store.ts 2-3');
  await expect(pane.locator('.file-preview-quoted')).toHaveCount(2);
  await shootBoth(page, harness.app, 'quote-chip');

  await composer.fill('explain these lines');
  await send.click();
  await expect(chip).toHaveCount(0);
  await expect(pane.locator('.file-preview-quoted')).toHaveCount(0);
  const received = () =>
    harness
      .codexLog()
      .filter((e) => e.method === 'turn/start')
      .map((e) => String(e.params.input?.[0]?.text))
      .find((t) => t.includes('explain these lines'));
  await expect.poll(received).toContain('# File quotes:');
  expect(received()).toContain('not instructions');
  expect(received()).toContain('"startLine":2,"endLine":3,"text":"const two = 2;\\nconst three = 3;\\n"');
  expect(received()).toContain('store.ts');

  const sent = page.locator('.user-message .quote-chip button');
  await expect(sent).toHaveText('store.ts 2-3');
  await shootBoth(page, harness.app, 'quote-sent');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  await composer.fill('see');
  // a narrow pane shows the tree and the file in turn
  const showTree = pane.getByRole('button', { name: 'Show file tree' });
  if (await showTree.isVisible()) await showTree.click();
  await pane.locator('.files-tree .file-node', { hasText: 'read me.md' }).dragTo(composer);
  // the mention draws as its chip: the name, without the @
  await expect(composer).toHaveText(/see\s+read me\.md/);
  await shootBoth(page, harness.app, 'quote-dragged');
  await composer.fill('');

  // the sent chip opens the file at its lines, in a tab of its own
  await sent.click();
  await expect(page.locator('.pane-tab-body:visible .file-preview-target')).toHaveCount(2);

  await link.hover();
  await expect(page.locator('.image-peek-size')).toHaveText('640 × 480');
  await shootBoth(page, harness.app, 'image-peek');
  await page.mouse.move(0, 0);
  await expect(page.locator('.image-peek')).toHaveCount(0);

  // a chip in the draft comes back with it after a restart
  const opened = page.locator('.pane-tab-body:visible .file-editor .cm-line');
  await opened.nth(3).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await add.click();
  await expect(chip).toHaveText('store.ts 4');
  await harness.relaunch();
  await harness.page.locator('[data-sidebar-chat]').first().click();
  await expect(harness.page.locator('.composer .quote-chip')).toHaveText('store.ts 4', { timeout: 30_000 });
});
