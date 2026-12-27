// Settings → Connectors is one short list of apps every agent can use: GitHub (off until turned on), Linear, Jira and the token code hosts, each a row with one control, connected in one dialog; no Quick Actions in an app that is not an installed .app. And the new-chat-link command (a mopilot:// link from a Quick Action) opens a new chat with its text drafted, unsent.
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

async function openSettings(page: Page) {
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
}

/** Each row of the page whose words are squeezed or which runs tall, and whether the page scrolls sideways. */
const badRows = (page: Page, maxHeight: number) =>
  page.evaluate((max) => {
    const bad: string[] = [];
    for (const row of document.querySelectorAll<HTMLElement>('.settings-page .settings-row')) {
      const text = row.querySelector<HTMLElement>(':scope > .settings-row-text');
      const box = row.getBoundingClientRect();
      if (!text || !box.width) continue;
      const name = (row.textContent ?? '').slice(0, 40);
      if (text.getBoundingClientRect().width < Math.min(200, box.width - 1)) bad.push(`narrow: ${name}`);
      if (max && box.height > max) bad.push(`tall ${Math.round(box.height)}: ${name}`);
      for (const c of row.querySelectorAll(':scope > .settings-row-control'))
        if (c.getBoundingClientRect().right > box.right + 1) bad.push(`control outside: ${name}`);
    }
    const page = document.querySelector('.settings-page')!;
    if (page.scrollWidth > page.clientWidth + 1) bad.push('sideways scroll');
    return bad;
  }, maxHeight);

test('Connectors is one short list of apps, and each opens the same dialog', async ({ page, harness }) => {
  await openSettings(page);
  await openSettingsSection(page, 'connectors');
  await expect(page.getByText('Every agent can use these.')).toBeVisible();
  await expect(page.getByText('Shared by every agent.')).toBeVisible();
  const row = (name: string) =>
    page.locator('.settings-row', {
      has: page.locator('.settings-row-title', {
        hasText: new RegExp(`^${name}$`),
      }),
    });
  // the GitHub server ships for macOS and Linux only (electron/platform/builtinConnectors.cjs GITHUB_ASSETS): Windows says so
  if (process.platform === 'win32') await expect(row('GitHub')).toContainText('Not available on this computer yet');
  else {
    await expect(row('GitHub')).toContainText('Issues and pull requests, with your gh login.');
    await expect(row('GitHub').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  }
  const names = ['Linear', 'Jira', 'Bitbucket', 'Azure DevOps', 'Gitea'];
  for (const name of names) await expect(row(name).getByRole('button', { name: `Connect ${name}` })).toBeVisible();
  await expect(page.locator('.settings-page .settings-row input[type="password"]')).toHaveCount(0);
  await expect(page.locator('.settings-row', { hasText: 'Quick Actions' })).toHaveCount(0);
  expect(await badRows(page, 96)).toEqual([]);
  await shootBoth(page, harness.app, 'connectors');

  const dialog = page.locator('.dialog');
  const field = (label: string) =>
    dialog.getByRole('textbox', { name: label, exact: true }).or(dialog.locator(`input[aria-label="${label}"]`));
  const connect = dialog.getByRole('button', { name: 'Connect', exact: true });
  // each refusal is one main makes itself: nothing leaves the computer
  const cases: {
    name: string;
    values: Record<string, string>;
    refusal: RegExp;
    /** no token page can be named from what was typed, so none is offered */
    noLink?: true;
  }[] = [
    {
      name: 'Linear',
      values: { 'Personal API key': 'not-a-key' },
      refusal: /isn’t a Linear personal API key/,
    },
    {
      name: 'Jira',
      values: { Site: 'nope', Token: 'pat' },
      noLink: true,
      refusal: /Enter your Jira site’s address/,
    },
    {
      name: 'Bitbucket',
      values: {
        'Atlassian account email': 'a@b.co',
        'Bitbucket API token': 'a b',
      },
      refusal: /Paste your Bitbucket API token/,
    },
    {
      name: 'Azure DevOps',
      values: {
        'Azure DevOps organization': 'not an org',
        'Personal access token': 't',
      },
      refusal: /as it appears in its links/,
    },
    {
      name: 'Gitea',
      values: { 'Gitea or Forgejo host': 'git.corp.test', 'Access token': 't' },
      refusal: /MoPilot reads codeberg\.org/,
    },
  ];
  for (const c of cases) {
    await row(c.name)
      .getByRole('button', { name: `Connect ${c.name}` })
      .click();
    await expect(dialog).toContainText(`Connect ${c.name}`);
    await expect(dialog.locator('input').first()).toBeFocused();
    await expect(connect).toBeDisabled();
    for (const [label, value] of Object.entries(c.values)) await field(label).fill(value);
    await field(Object.keys(c.values).at(-1)!).press('Enter');
    await expect(dialog.getByRole('alert')).toContainText(c.refusal);
    for (const [label, value] of Object.entries(c.values)) await expect(field(label)).toHaveValue(value);
    await expect(dialog.getByRole('link', { name: 'Create a token' })).toHaveCount(c.noLink ? 0 : 1);
    // Escape on the dialog's own buttons closes it and stays in Settings
    await dialog.getByRole('button', { name: 'Cancel' }).focus();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Every agent can use these.')).toBeVisible();
    await expect(row(c.name).getByRole('button', { name: `Connect ${c.name}` })).toBeFocused();
  }

  await row('Jira').getByRole('button', { name: 'Connect Jira' }).click();
  await expect(dialog.getByText('Account email (optional)')).toBeVisible();
  await field('Site').fill('https://corp.example/jira/secure/Dashboard.jspa');
  await expect(dialog.getByRole('link', { name: 'Create a token' })).toHaveAttribute(
    'href',
    /^https:\/\/corp\.example\/jira\/secure\/ViewProfile\.jspa/,
  );
  await field('Site').fill('https://acme.atlassian.net');
  await expect(dialog.getByText('Account email (optional)')).toHaveCount(0);
  await expect(field('Account email')).toBeVisible();
  await shootBoth(page, harness.app, 'connect-jira');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('no settings page squeezes a row’s words or scrolls sideways', async ({ page }) => {
  await openSettings(page);
  // an entry with an arrow opens outside Settings
  const items = page.locator('.settings-nav .side-row:not(:has(.side-row-trailing))');
  await expect(items.filter({ hasText: 'Connectors' })).toBeVisible();
  const found: Record<string, string[]> = {};
  const count = await items.count();
  let seen = 0;
  for (let i = 0; i < count; i++) {
    const name = ((await items.nth(i).textContent()) ?? '').trim();
    if (/back/i.test(name)) continue;
    await items.nth(i).click();
    await expect(page.locator('.settings-page')).toBeVisible();
    // the page's own reads fill its rows a moment later
    await page.waitForTimeout(500);
    const bad = await badRows(page, 0);
    if (bad.length) found[name] = bad;
    seen++;
  }
  expect(seen).toBeGreaterThan(10);
  expect(found).toEqual({});
});

const send = (h: Harness, arg: unknown) =>
  h.app.evaluate(({ BrowserWindow }, a) => BrowserWindow.getAllWindows()[0].webContents.send('app:command', 'new-chat-link', a), arg);

test('a link opens a new chat with its text drafted, not sent', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await send(harness, { folder: null, text: 'Summarize the selected text' });
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(composer).toHaveText('Summarize the selected text');
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
});
