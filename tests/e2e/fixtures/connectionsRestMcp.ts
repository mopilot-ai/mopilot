// The MCP servers part of sweep-connections-rest.spec.ts: the add panel, Import, a command reviewed by keyboard, a token typed twice, a key left in an address and a sign-in in the browser.
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, type Harness } from './app';
import { startOAuth } from './connectionsRest';
import { captureExternal } from './externalUrls';

export async function mcpControls(page: Page, harness: Harness, { flaky, flag }: { flaky: string; flag: string }) {
  const toast = (text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
  // MCP servers
  const mcp = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'MCP servers' }) });
  const addServer = mcp.getByRole('button', { name: 'Add', exact: true }).first();
  const panel = page.getByRole('group', { name: 'Add an MCP server' });
  await addServer.click();
  await expect(panel).toBeVisible();
  await mcp.locator('.mcp-head-actions').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await addServer.click();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toHaveCount(0);

  const importButton = mcp.getByRole('button', { name: 'Import', exact: true }).first();
  const importing = page.getByRole('group', { name: 'Import MCP servers' });
  const found = importing.getByRole('checkbox');
  await importButton.click();
  await found.check();
  await importing.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.mcp-server')).toHaveCount(0);
  await importButton.click();
  await expect(importing.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await found.press('Space');
  await importing.getByRole('button', { name: 'Import 1' }).click();
  await toast('Imported 1 server');
  const imported = page.locator('.mcp-server', { hasText: 'imported' });
  await expect(imported).toContainText('On, 2 tools');
  await importButton.click();
  await expect(importing).toContainText('Already added');
  await expect(found).toBeDisabled();
  await importing.getByRole('button', { name: 'Cancel' }).click();

  // a command, by keyboard: Enter goes to the review, Back keeps what was typed
  await addServer.click();
  await panel.getByLabel('Name').fill('Flaky');
  await panel.getByLabel('Command').fill(`node ${flaky}`);
  await panel.getByLabel('Command').press('Enter');
  const review = page.getByRole('group', { name: 'Review before it runs' });
  await expect(review.getByRole('button', { name: 'Back' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByLabel('Name')).toHaveValue('Flaky');
  await panel.getByLabel('Name').press('Enter');
  await review.getByRole('button', { name: 'Add and run' }).click();
  const row = (name: string) => page.locator('.mcp-server', { hasText: name });
  const details = (name: string) => page.getByRole('group', { name: `Details of ${name}` });
  const title = (name: string) => row(name).getByRole('button', { name, exact: true });
  await title('Flaky').press('Enter');
  await expect(details('Flaky').getByText('Problem')).toBeVisible();
  fs.writeFileSync(flag, '');
  await details('Flaky').getByRole('button', { name: 'Try again' }).click();
  await expect(row('Flaky')).toContainText('On, 2 tools');
  await title('Flaky').press('Enter');
  await expect(details('Flaky')).toHaveCount(0);

  // a token server: typed with the address, signed out, then typed on its row
  await addServer.click();
  await panel.getByRole('button', { name: 'Address', exact: true }).click();
  await panel.getByLabel('Name').fill('Bear');
  await panel.getByLabel('Address').fill('http://127.0.0.1:9/mcp');
  await panel.getByRole('button', { name: 'Token', exact: true }).click();
  await panel.getByLabel('Token', { exact: true }).fill('first');
  await panel.getByLabel('Token', { exact: true }).press('Enter');
  await title('Bear').click();
  const bear = details('Bear');
  const addToken = bear.getByRole('button', { name: 'Add token' });
  const token = bear.getByLabel('Token for Bear');
  await bear.getByRole('button', { name: 'Sign out' }).click();
  await expect(bear).toContainText('Not signed in');
  await addToken.click();
  await token.press('Escape');
  await expect(token).toHaveCount(0);
  await expect(addToken).toBeFocused();
  await addToken.click();
  await bear.getByRole('button', { name: 'Cancel' }).click();
  await expect(token).toHaveCount(0);
  await addToken.click();
  await token.fill('second');
  await token.press('Enter');
  await expect(bear.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await bear.getByRole('button', { name: 'Remove Bear' }).click();
  await bear.getByRole('button', { name: 'Keep' }).click();
  await expect(bear.getByRole('button', { name: 'Remove Bear' })).toBeVisible();

  // a key left in the address: no sign-in of its own
  await addServer.click();
  await panel.getByRole('button', { name: 'Address', exact: true }).click();
  await panel.getByLabel('Name').fill('Unkept');
  await panel.getByLabel('Address').fill('http://127.0.0.1:9/mcp?api_key=SECRET123VALUEHERE');
  await panel.getByRole('checkbox').uncheck();
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await title('Unkept').click();
  await expect(details('Unkept')).toBeVisible();
  await expect(details('Unkept').getByText('Sign-in', { exact: true })).toHaveCount(0);

  // sign in with the browser: cancel, then finish it, then sign out
  const oauth = await startOAuth();
  await addServer.click();
  await panel.getByRole('button', { name: 'Address', exact: true }).click();
  await panel.getByLabel('Name').fill('Guarded');
  await panel.getByLabel('Address').fill(`${oauth.url}/mcp`);
  await panel.getByRole('button', { name: 'Sign in with browser' }).click();
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await title('Guarded').click();
  const guarded = details('Guarded');
  const signIn = guarded.getByRole('button', { name: 'Sign in', exact: true });
  await signIn.click();
  await expect(guarded).toContainText('Waiting for the browser');
  await guarded.getByRole('button', { name: 'Cancel' }).click();
  await expect(guarded).toContainText('Not signed in');
  const before = await captureExternal(harness);
  await signIn.click();
  await expect.poll(async () => (await before()).length).toBeGreaterThan(0);
  const asked = new URL((await before()).at(-1)!);
  const back = `${asked.searchParams.get('redirect_uri')}?code=e2e&state=${asked.searchParams.get('state')}`;
  expect((await fetch(back)).ok).toBe(true);
  await guarded.getByRole('button', { name: 'Sign out' }).click({ timeout: 30_000 });
  await expect(guarded).toContainText('Not signed in');
  oauth.server.closeAllConnections();
  oauth.server.close();
}
