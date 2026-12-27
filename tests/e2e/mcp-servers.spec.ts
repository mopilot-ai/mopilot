// Settings › Connectors › MCP servers: the one list of MCP servers for this Mac. Add a server by pasting its JSON (a command shows its exact line before it can run), see its state, turn it off and on, choose the agents it is offered to, and remove it; Import lists the servers in Claude Code's and Codex's configs.
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import type { Page } from '@playwright/test';

test.use({ harnesses: 'both', seed: { uiState: { prefs: SYSTEM_THEME.prefs } } });

async function openMcpServers(page: Page) {
  if (!(await page.locator('.settings-nav').isVisible())) {
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
  }
  await openSettingsSection(page, 'connectors');
  await page.locator('.settings-group', { hasText: 'MCP servers' }).scrollIntoViewIfNeeded();
}

test('MCP servers: add by pasting JSON with the command reviewed first, switch it off and on, choose agents, remove it', async ({
  page,
  harness,
}) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openMcpServers(page);
  await expect(page.getByText('No servers yet')).toBeVisible();
  await shootBoth(page, harness.app, 'mcp-servers-empty');

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Paste JSON' }).click();
  await page
    .getByLabel('JSON config')
    .fill(JSON.stringify({ mcpServers: { Local: { command: 'node', args: ['-e', '0'], env: { TOKEN: 'hush' } } } }));
  await page.getByRole('button', { name: 'Review' }).click();
  const review = page.getByRole('group', { name: 'Review before it runs' });
  await expect(review.locator('code')).toHaveText('node -e 0');
  await expect(review).toContainText('TOKEN');
  await expect(review).not.toContainText('hush');
  await shootBoth(page, harness.app, 'mcp-servers-review');
  await review.getByRole('button', { name: 'Add and run' }).click();

  const row = page.locator('.mcp-server', { hasText: 'Local' });
  await expect(row).not.toContainText('hush');
  await row.click();
  const detail = page.getByRole('group', { name: 'Details of Local' });
  await expect(detail).toBeVisible();
  await shootBoth(page, harness.app, 'mcp-servers-added');

  const power = row.getByRole('switch', { name: 'Local on or off' });
  await power.click();
  await expect(row).toContainText('Off');
  await power.click();
  await expect(row).not.toContainText(/Off$/);

  await expect(detail).toContainText('Claude Code');
  const codexSwitch = detail.getByRole('switch', { name: 'Local for Codex' });
  await codexSwitch.click();
  await expect(detail).toContainText('Not offered');
  await codexSwitch.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'mcp-servers-agents');

  await detail.getByRole('button', { name: 'Remove Local' }).click();
  await detail.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('No servers yet')).toBeVisible();
});

test('MCP servers: Import opens, and an address server that cannot start says why on its row', async ({ page, harness }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openMcpServers(page);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Import MCP servers' })).toBeVisible();
  await shootBoth(page, harness.app, 'mcp-servers-import');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Address', exact: true }).click();
  await page.getByLabel('Name').fill('Nowhere');
  await page.getByLabel('Address').fill('http://127.0.0.1:9/mcp');
  await page.getByRole('group', { name: 'Add an MCP server' }).getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.locator('.mcp-server', { hasText: 'Nowhere' });
  await row.click();
  const detail = page.getByRole('group', { name: 'Details of Nowhere' });
  await expect(detail.getByText('Problem')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Try again' })).toBeVisible();
  await shootBoth(page, harness.app, 'mcp-servers-error');
});

test('MCP servers: an address with a key in its query offers to keep it apart, and the row never shows it again', async ({
  page,
  harness,
}) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openMcpServers(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Address', exact: true }).click();
  await page.getByLabel('Name').fill('Keyed');
  await page.getByLabel('Address').fill('https://team.example/mcp?api_key=SECRET123VALUEHERE');
  const notice = page.getByText(/holds a key \(api_key\)\. Keep it apart\./);
  await expect(notice).toBeVisible();
  await notice.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'mcp-servers-by-address-with-sign-in');
  await page.getByRole('group', { name: 'Add an MCP server' }).getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.locator('.mcp-server', { hasText: 'Keyed' });
  await expect(row).not.toContainText('SECRET123VALUEHERE');
  await expect(row).toContainText('https://team.example/mcp');
});

test('MCP servers: a pasted entry an agent cannot run says why beside the ones that can; a row that needs a sign-in is open on its own', async ({
  page,
  harness,
}) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openMcpServers(page);

  // Paste mode: one runnable server and one on the older SSE transport, which this app does not run
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Paste JSON' }).click();
  await page.getByLabel('JSON config').fill(
    JSON.stringify({
      mcpServers: {
        fast: { command: 'node', args: ['-e', '0'] },
        old: { type: 'sse', url: 'https://old.example/mcp' },
      },
    }),
  );
  const badEntry = page.getByText(/old uses the older SSE transport/);
  await expect(badEntry).toBeVisible();
  await badEntry.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'mcp-servers-paste-with-one-bad-entry');
  await page.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('group', { name: 'Review before it runs' }).getByRole('button', { name: 'Add and run' }).click();
  await expect(page.locator('.mcp-server', { hasText: 'fast' })).toBeVisible();

  // Address mode, sign in with the browser: before that happens the row needs a sign-in, a state that is neither on nor an error
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Address', exact: true }).click();
  await page.getByLabel('Name').fill('Needs a sign-in');
  await page.getByLabel('Address').fill('https://signed.example/mcp');
  await page.getByRole('button', { name: 'Sign in with browser' }).click();
  await page.getByRole('group', { name: 'Add an MCP server' }).getByRole('button', { name: 'Add', exact: true }).click();
  const signRow = page.locator('.mcp-server', { hasText: 'Needs a sign-in' });
  await signRow.click();
  const signDetail = page.getByRole('group', { name: 'Details of Needs a sign-in' });
  await expect(signDetail).toBeVisible();
  await expect(signRow).toContainText('Needs sign-in');
  await signRow.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'mcp-servers-an-open-row');

  // the full list, every server here in its own different state: ended at once, could not connect, off, needs a sign-in
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Address', exact: true }).click();
  await page.getByLabel('Name').fill('Unreachable');
  await page.getByLabel('Address').fill('http://127.0.0.1:9/mcp');
  await page.getByRole('group', { name: 'Add an MCP server' }).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.mcp-server', { hasText: 'Unreachable' })).toContainText('Could not connect');
  const fastRow = page.locator('.mcp-server', { hasText: 'fast' });
  await fastRow.getByRole('switch', { name: /on or off/ }).click();
  await expect(fastRow).toContainText('Off');
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.locator('.settings-group', { hasText: 'MCP servers' }).scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'mcp-servers-list-with-every-state');
});
