// The message field when something is missing: no agent to run a chat, and an agent whose lists fail to load.
// e2e-covers: src/components/composer/ src/components/harnessPicker/rows.tsx
// e2e-runner: nightly
import { test, expect } from './fixtures/app';

test.describe('no agent installed', () => {
  test.use({ harnesses: 'none' });
  test('the new chat page asks to connect an agent, and Continue says why it cannot go on', async ({ page }) => {
    await expect(page.getByText('Connect your coding agents')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByText('Connect an agent to continue.')).toBeVisible();
  });
});

test.describe('failed loads', () => {
  test.use({
    harnesses: 'codex',
    env: { FAKE_CODEX_FAIL: 'model/list,plugin/list,turn/start' },
    seed: { uiState: { prefs: { defaultHarness: 'codex' } } },
  });
  test('each failed list says so, and a message that fails to start can be sent again', async ({ page, harness }) => {
    const box = page.getByRole('textbox', { name: 'Message', exact: true });
    await expect(box).toBeVisible();
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await expect(page.locator('.add-panel')).toContainText("Couldn't list your plugins");
    await page.keyboard.press('Escape');
    await box.fill('will fail');
    await box.press('Enter');
    await expect(page.getByRole('main')).toContainText('turn/start failed');
    const starts = () => harness.codexLog().filter((e) => e.method === 'turn/start' && e.params?.input?.[0]?.text === 'will fail');
    const before = starts().length;
    await page.getByRole('main').getByRole('button', { name: 'Send', exact: true }).first().click();
    await expect.poll(() => starts().length).toBeGreaterThan(before);
    await page.getByRole('button', { name: 'Select model' }).click();
    const toList = page.getByRole('button', { name: 'Select harness and model' });
    await expect(toList.or(page.locator('.hp-harnesses')).first()).toBeVisible();
    if (await toList.isVisible()) await toList.click();
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Codex' }).click();
    const none = page.getByText('No models listed');
    await expect(none).toBeVisible({ timeout: 20_000 });
    await page.locator('.hp-mini.primary', { hasText: 'Settings' }).click();
    await expect(page.getByText('Back to app')).toBeVisible();
  });
});
