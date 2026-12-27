// The welcome page's remaining buttons: every agent row opening and closing, installing by hand, the Chrome step, MoPilot's and ChatGPT's browser sign-ins cancelled and reopened.
// e2e-covers: src/components/pages/Welcome.tsx src/components/pages/WelcomeAgents.tsx src/components/pages/WelcomeChrome.tsx
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { connectWith, welcomeHeading } from './fixtures/welcome';

const row = (page: Page, label: string) =>
  page.getByRole('listitem').filter({ has: page.locator('.welcome-row-label', { hasText: label }) });
const asked = (harness: Harness) =>
  harness.app.evaluate(() => Object.values(((globalThis as any).__calls ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0));

test.describe('no agent yet', () => {
  test.use({ harnesses: 'none', mainRequire: ['tests/e2e/fixtures/sweep-work-faults.cjs'].map((f) => `${process.cwd()}/${f}`) });

  test('sweep-work: each agent row opens and closes, install by hand and Re-check ask, and Chrome’s step opens', async ({
    page,
    harness,
  }) => {
    test.setTimeout(240_000);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const opened = await captureExternal(harness);
    const actions = page.locator('.welcome-row-head button.welcome-row-action[aria-expanded]');
    await expect(actions.first()).toBeVisible();
    const count = await actions.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i++) {
      const action = actions.nth(i);
      await action.click();
      await expect(action).toHaveAttribute('aria-expanded', 'true');
      await expect(action).toHaveText('Close');
      await action.click();
      await expect(action).toHaveAttribute('aria-expanded', 'false');
    }

    const codex = row(page, 'Codex');
    await codex.getByRole('button', { name: 'Install', exact: true }).click();
    await codex.getByRole('button', { name: 'Other ways to install' }).click();
    await codex.getByRole('button', { name: "I'll do it myself" }).click();
    await expect.poll(async () => (await opened()).join()).toMatch(/https:/);
    const before = await asked(harness);
    await codex.getByRole('button', { name: 'Re-check' }).click({ timeout: 30_000 });
    await expect.poll(() => asked(harness)).toBeGreaterThan(before);

    // the step is main's to run (it opens Chrome itself): made to fail here, so no browser starts and the page says so
    const channels = ['availability:chromeInstall', 'availability:chromePair', 'availability:chromeAllow'];
    await harness.app.evaluate((_e, all) => void ((globalThis as any).__fail = Object.fromEntries(all.map((c) => [c, true]))), channels);
    await page.getByTestId('welcome-chrome').getByRole('button').first().click();
    await expect(page.getByText(/disk gone/).first()).toBeVisible();
  });
});

test.describe('Codex signed out, its browser sign-in unanswered', () => {
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_AUTH: 'signed-out', FAKE_CODEX_LOGIN_HANG: '1' } });

  test('sweep-work: Sign in with ChatGPT can be reopened and cancelled', async ({ page, harness }) => {
    // the link to the sign-in page is offered after two minutes of waiting
    test.setTimeout(360_000);
    const opened = await captureExternal(harness);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const codex = await connectWith(page, 'Codex', 'ChatGPT account');
    const signIn = codex.getByRole('button', { name: 'Sign in with ChatGPT' });
    await signIn.click();
    await expect.poll(async () => (await opened()).length).toBe(1);
    await codex
      .getByRole('link', { name: 'Open the sign-in page again' })
      .or(codex.getByRole('button', { name: 'Open the sign-in page again' }))
      .click({ timeout: 150_000 });
    await expect.poll(opened).toEqual(['https://auth.example.test/codex', 'https://auth.example.test/codex']);
    await codex.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => harness.codexLog().some((e) => e.method === 'account/login/cancel')).toBe(true);
    await expect(signIn).toBeEnabled();
  });
});

test.describe('an agent that signs in from its own terminal command', () => {
  test.use({ harnesses: 'none', acp: { opencode: { needsAuth: true, authMethods: [] } } });

  test('sweep-work: opencode’s Sign in in a terminal opens its login', async ({ page }) => {
    test.setTimeout(180_000);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const opencode = row(page, 'opencode');
    await opencode.getByRole('button', { name: 'Sign in', exact: true }).click({ timeout: 45_000 });
    await opencode.getByRole('button', { name: 'Sign in in a terminal' }).click();
    await expect(opencode.locator('.basic-login-term')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('paying with MoPilot credits, signed out of MoPilot', () => {
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_AUTH: 'signed-out' } });

  test('sweep-work: Sign in to MoPilot opens the browser and can be cancelled', async ({ page, harness }) => {
    test.setTimeout(180_000);
    const opened = await captureExternal(harness);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const codex = await connectWith(page, 'Codex', 'MoPilot credits');
    const signIn = codex.getByRole('button', { name: 'Sign in to MoPilot' });
    await signIn.click();
    await expect.poll(async () => (await opened()).length).toBe(1);
    await codex.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(signIn).toBeEnabled();
  });
});

test.describe('paying with MoPilot credits, once signed in', () => {
  test.use({
    harnesses: 'codex',
    env: { FAKE_CODEX_AUTH: 'signed-out' },
    mainRequire: [`${process.cwd()}/tests/e2e/fixtures/sweep-work-faults.cjs`],
  });

  test('sweep-work: Buy credits opens the credits page while the agent connects', async ({ page, harness }) => {
    test.setTimeout(180_000);
    const opened = await captureExternal(harness);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const codex = await connectWith(page, 'Codex', 'MoPilot credits');
    // switching the agent over is held, so its row stays on its way there
    await harness.app.evaluate(() => void ((globalThis as any).__hold = { 'accounts:setMode': true }));
    // main reports the finished sign-in, as it does when the browser hands the account back
    await harness.app.evaluate(({ BrowserWindow }) => {
      const account = { signedIn: true, signingIn: false, user: { email: 'credits@example.test' } };
      const status = { ...account, balanceMicros: null, shareUsageData: null, modelCaps: null };
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('mopilot:event', status);
    });
    await codex.getByRole('button', { name: 'Buy credits' }).click();
    await expect.poll(async () => (await opened()).join(' ')).toContain('/credits');
  });
});
