// Bug bash 2026-12-26: the ways on from a failure are pressed in the real app: a Bots store that cannot open and a saved SOUL.md.
// e2e-runner: nightly
import { test, expect } from './fixtures/app';

test.describe('a Bots store that cannot open', () => {
  test.use({
    harnesses: 'both',
    env: { MOPILOT_FLAGS: 'molly=1' },
    seed: { userData: { 'molly/molly.db': 'not a database' } },
  });

  test('its sidebar row stays and leads to Show the copy and Start again', async ({ page, harness }) => {
    await page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your bots could not open' })).toBeVisible();
    await harness.app.evaluate(({ shell }) => {
      shell.showItemInFolder = (file: string) => void ((globalThis as any).shown = file);
    });
    await page.getByRole('button', { name: 'Show the copy' }).click();
    await expect.poll(() => harness.app.evaluate(() => (globalThis as any).shown as string)).toContain('molly');
    await page.getByRole('button', { name: 'Start again' }).click();
    // a fresh store: the page is back to working bots
    await expect(page.getByRole('heading', { name: 'Your bots could not open' })).toHaveCount(0);
  });
});

test.describe('a bot', () => {
  test.use({ harnesses: 'both', env: { MOPILOT_FLAGS: 'molly=1' } });

  test('saving SOUL.md says Saved', async ({ page }) => {
    await page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true }).click();
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    const soul = page.getByRole('textbox', { name: 'SOUL.md' });
    await soul.fill('A careful helper.');
    await page.getByRole('button', { name: 'Save SOUL.md' }).click();
    await expect(page.getByText(/Saved\./)).toBeVisible();
    await expect(soul).toHaveValue('A careful helper.');
  });
});
