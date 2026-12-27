// CUJ onboarding-tour: the welcome page's rows for Claude Code, Codex, Antigravity and opencode in every state a new user
// meets (not installed, installing with its progress, install failed, installed but signed out, signing in, a failed
// sign-in, signed in), each shot for the visual review of an onboarding change. Installs run a fake `curl` on the login
// shell's PATH, so nothing is downloaded; sign-ins run the fake agents' own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { agentRow, welcomeHeading } from './fixtures/welcome';

/**
 * A `curl` that answers each official install script with a stand-in: Codex's runs on, Antigravity's grows the file
 * its download is watched by, opencode's fails.
 */
const FAKE_TOOLS = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-onboarding-tools-'));
fs.writeFileSync(
  path.join(FAKE_TOOLS, 'curl'),
  [
    '#!/bin/sh',
    'for a; do u=$a; done',
    'case "$u" in',
    '  *antigravity*) echo \'d=$HOME/.cache/antigravity/staging; mkdir -p $d; echo "Downloading Antigravity..."; while :; do head -c 3000000 /dev/zero >> $d/agy.tar.gz; sleep 1; done\' ;;',
    '  *codex*) echo \'echo "Downloading Codex..."; sleep 600\' ;;',
    '  *) echo \'echo "Installing opencode..."; echo "error: this Mac is not supported" >&2; exit 1\' ;;',
    'esac',
    '',
  ].join('\n'),
  { mode: 0o755 },
);

const welcomeFirst = { uiState: { prefs: { welcomeDone: false } } };
/** Antigravity installed and signed out: its Google sign-in first, waiting like a browser sign-in. */
const AGY_SIGNED_OUT = {
  antigravity: {
    needsAuth: true,
    browserLogin: true,
    authMethods: [
      { id: 'oauth-personal', name: 'Log in with Google' },
      { id: 'gemini-api-key', name: 'Use Gemini API key' },
    ],
  },
  opencode: {},
};

const list = (page: Page) => page.getByRole('list', { name: 'Coding agents' });

/** A shot of the page, or of one part of it, named after the theme the app painted (fixtures/shoot.ts). */
async function shoot(page: Page, name: string, part?: Locator) {
  const theme = await page.locator('html').getAttribute('data-theme');
  await (part ?? page).screenshot({
    animations: 'disabled',
    path: test.info().outputPath(`${name}-${theme}.png`),
  });
}

test.describe('nothing installed', () => {
  test.use({ harnesses: 'none', shellPath: [FAKE_TOOLS], seed: welcomeFirst });

  test('not installed, installing with progress, install failed', async ({ page }) => {
    test.setTimeout(120_000);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    await shoot(page, '01-welcome');
    for (const name of ['Codex', 'Antigravity', 'opencode'])
      await agentRow(page, name).getByRole('button', { name: 'Install', exact: true }).click();
    await shoot(page, '02-install-open', list(page));
    for (const name of ['Codex', 'Antigravity', 'opencode'])
      await agentRow(page, name)
        .getByRole('button', { name: /^Run curl/ })
        .first()
        .click();
    await expect(agentRow(page, 'Antigravity').getByText(/Downloading · \d+ MB/)).toBeVisible({ timeout: 20_000 });
    await expect(agentRow(page, 'opencode').getByText("Couldn't install opencode.")).toBeVisible({ timeout: 20_000 });
    await shoot(page, '03-installing-and-failed', list(page));
    await agentRow(page, 'opencode').getByRole('button', { name: 'Show output' }).click();
    await shoot(page, '04-failed-output', agentRow(page, 'opencode'));
  });
});

test.describe('installed, signed out', () => {
  // Codex installed and signed out, Claude Code signed out: the page stays up until the user goes on (opencode already
  // runs, so it doesn't move on by itself once one connects here)
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_AUTH: 'signed-out' }, acp: AGY_SIGNED_OUT, seed: welcomeFirst });

  test('sign in, signing in, a failed sign-in, then signed in with the account shown', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    const agy = agentRow(page, 'Antigravity');
    const codex = agentRow(page, 'Codex');
    const claude = agentRow(page, 'Claude Code');
    await expect(agy.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(codex.getByRole('button', { name: /^(Connect|Sign in)$/ })).toBeVisible({ timeout: 30_000 });
    await shoot(page, '05-signed-out');
    for (const row of [claude, codex, agy]) await row.getByRole('button', { name: /^(Connect|Sign in)$/ }).click();
    await shoot(page, '06-sign-in-open', list(page));
    await agy.getByRole('button', { name: /^(Log|Sign) in with Google$/ }).click();
    await expect(agy.getByText('Finish signing in in your browser…')).toBeVisible();
    await shoot(page, '07-signing-in', agy);
    // Cancel gives the button back, and it starts again
    await agy.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(agy.getByText('Finish signing in in your browser…')).toHaveCount(0);
    await agy.getByRole('button', { name: /^(Try again|(Log|Sign) in with Google)$/ }).click();
    await expect(agy.getByText('Finish signing in in your browser…')).toBeVisible();
    // the browser sign-in fails: said under the row
    const state = path.join(harness.dir, 'fake-acp-antigravity-state');
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'browser-fail'), 'Access denied by your organization.');
    await expect(agy.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await shoot(page, '08-sign-in-failed', agy);
    // tried again, it goes through; Codex's ChatGPT sign-in completes by itself in the fake
    fs.rmSync(path.join(state, 'browser-fail'));
    await agy.getByRole('button', { name: /^(Try again|(Log|Sign) in with Google)$/ }).click();
    // the account agy's own server logs at sign-in (electron/harness/quirks/antigravityAccount.cjs)
    const logs = path.join(harness.dir, 'home', '.gemini', 'antigravity-cli', 'log');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'acp-server-1.log'), 'applyAuthResult: email=ada@example.test, tier=free\n');
    fs.writeFileSync(path.join(state, 'browser-ok'), '');
    await codex.getByRole('button', { name: /Sign in with ChatGPT/ }).click();
    await expect(agy.getByText('Connected')).toBeVisible({ timeout: 30_000 });
    await expect(codex.getByText('Connected')).toBeVisible({ timeout: 30_000 });
    // each says whose account it is
    await expect(codex.getByText('fake-user@example.test')).toBeVisible();
    await expect(agy.getByText('ada@example.test')).toBeVisible({ timeout: 30_000 });
    await shoot(page, '09-signed-in');
  });
});
