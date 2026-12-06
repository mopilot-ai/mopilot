// A reply's `index.html` that is a dev server's entry (a Vite page, as MoPilot's own is) opens as source in the file pane
// with a notice, never as a file: page stuck on its placeholder; a self-contained page still opens in a browser tab.
// e2e-covers: src/session/open.ts electron/capabilities/browser/localPages.cjs electron/app/ipc/browserData.cjs
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'claude' });
test('a Vite index.html named in a reply opens as source with a notice, not as a dead page', async ({ page, harness }) => {
  test.setTimeout(120_000);
  const folder = path.join(harness.dir, 'home', 'work', 'app');
  const design = path.join(folder, 'designs', 'sidebar-top-redesign');
  fs.mkdirSync(design, { recursive: true });
  // the repository's own entry, as the reported click found it: its script is the dev server's root
  fs.writeFileSync(
    path.join(folder, 'index.html'),
    '<!doctype html><html><body><div id="root">Opening App…</div><script type="module" src="/src/launch.ts"></script></body></html>',
  );
  fs.writeFileSync(path.join(design, 'mock.html'), '<!doctype html><meta charset="utf-8"><title>Mock</title><h1>Sidebar mock</h1>');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  await harness.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as any;
  }, folder);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  await expect(page.getByRole('button', { name: 'Change project: app' })).toBeVisible();
  // the reported reply's words: the fake answers with them
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('The files are in `designs/sidebar-top-redesign/` (`index.html`), and `designs/sidebar-top-redesign/mock.html`.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const answer = page.locator('.assistant-message').filter({ hasText: 'The files are in' }).last();
  const entry = answer.locator('a.md-path', { hasText: /^index\.html$/ });
  await expect(entry).toHaveAttribute('title', path.join(folder, 'index.html'), { timeout: 30_000 });

  const filePages = () =>
    harness.app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((w) => !w.isDestroyed() && w.getURL().startsWith('file:') && !w.getURL().includes('/dist/'))
        .map((w) => w.getURL()),
    );
  await entry.click();
  await expect(page.locator('.toast', { hasText: 'index.html loads its scripts from a dev server' })).toBeVisible({ timeout: 15_000 });
  // its source is in the file pane, and no tab ever loaded it as a page
  await expect(page.getByRole('button', { name: 'View rendered', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.side-pane')).toContainText('/src/launch.ts');
  await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toHaveCount(0);
  expect((await filePages()).filter((u) => u.endsWith('/index.html'))).toEqual([]);

  // a self-contained page still opens as a page in a browser tab
  await answer.locator('a.md-path', { hasText: 'mock.html' }).click();
  await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toHaveValue(path.join(design, 'mock.html'), {
    timeout: 30_000,
  });
  await expect.poll(async () => (await filePages()).some((u) => u.endsWith('/mock.html')), { timeout: 30_000 }).toBe(true);
});
