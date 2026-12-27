// The welcome page's smaller controls: each is pressed and its result asserted.
// e2e-covers: src/components/pages/Welcome.tsx src/components/pages/WelcomeAgents.tsx
import { test, expect } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { agentRow, welcomeHeading } from './fixtures/welcome';

const fresh = { uiState: { prefs: { welcomeDone: false } } };

test.describe('nothing installed', () => {
  test.use({ harnesses: 'none', seed: fresh });
  test("I'll do it myself opens the vendor's install page", async ({ page, harness }) => {
    await captureExternal(harness);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    const codex = agentRow(page, 'Codex');
    await codex.getByRole('button', { name: 'Install', exact: true }).click();
    await codex.getByRole('button', { name: "I'll do it myself" }).click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1)).toMatch(/^https:\/\//);
  });
});

test.describe('a signed-out Codex and an agent that signs in through the browser', () => {
  test.use({
    harnesses: 'codex',
    env: { FAKE_CODEX_AUTH: 'signed-out' },
    acp: { gemini: { needsAuth: true, browserLogin: true, authMethods: [{ id: 'oauth', name: 'Log in with Google' }] } },
    seed: fresh,
  });
  test('Cancel ends the browser wait; Sign in with ChatGPT opens its page and connects', async ({ page, harness }) => {
    await captureExternal(harness);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    const gemini = agentRow(page, 'Gemini');
    await gemini.getByRole('button', { name: 'Sign in', exact: true }).click();
    await gemini.getByRole('button', { name: /Google/ }).click();
    const cancel = gemini.getByRole('button', { name: 'Cancel', exact: true });
    await cancel.click();
    await expect(cancel).toHaveCount(0);
    await expect(gemini.getByRole('button', { name: /Google/ })).toBeVisible();

    const codex = agentRow(page, 'Codex');
    await codex.getByRole('button', { name: 'Sign in', exact: true }).click();
    await codex.getByRole('button', { name: 'Sign in with ChatGPT' }).click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1)).toContain('auth.example.test');
  });
});

test.describe('a Codex that cannot run', () => {
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_QUIT_ON_START: '1' }, seed: fresh });
  test("its Settings button opens that agent's Advanced tab", async ({ page }) => {
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    await agentRow(page, 'Codex').getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 30_000 });
    await expect(page.locator('.settings-tabs').getByRole('button', { name: 'Advanced', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
