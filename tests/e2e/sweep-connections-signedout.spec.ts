// Settings › Connections from signed out to signed in, in the real app (#6588): the way in is there while signed out, Connect signs in and shows the QR code, an old ssh link opens Control other devices, a saved SSH host is set up, colored and removed, and Codex's Remote Control is on Codex's own page. Both tabs, both themes, at 1024x682.
// e2e-covers: src/components/pages/settings/ConnectionsTabs.tsx src/components/pages/settings/MobileRemote.tsx src/components/pages/settings/OtherDevices.tsx src/components/pages/settings/Connections.tsx src/components/pages/settings/RemoteControl.tsx src/lib/phoneEntry.ts electron/app/ipc/remoteSettings.cjs shared/connectionLink.mjs
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { fakeRelayPort, startFakeRelay } from './fixtures/fakeRelay';
import { openConnections, openSettingsSection } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const port = fakeRelayPort(Number(process.env.TEST_PARALLEL_INDEX ?? 0));
let relay: Awaited<ReturnType<typeof startFakeRelay>>;
test.beforeAll(async () => {
  relay = await startFakeRelay(port, { signIn: true });
});
test.afterAll(() => relay.stop());
test.use({
  harnesses: 'codex',
  seed: { uiState: { ...SYSTEM_THEME, prefs: { ...SYSTEM_THEME.prefs, sshHosts: ['me@box', 'plain@other'] } } },
  env: {
    MOPILOT_FLAGS: 'remote.enabled=1,host.enabled=1,host.codePair=0',
    MOPILOT_API: `http://127.0.0.1:${port}`,
    MOPILOT_RELAY_URL: `ws://127.0.0.1:${port}/v1/ws`,
  },
});

/** Nothing scrolls sideways and no row's text is squeezed to a sliver. */
async function fits(page: Page) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.settings-group, .settings-row, .conn-tabs'))
      if (el.scrollWidth > el.clientWidth + 1) out.push(`overflow: ${el.textContent?.slice(0, 40)}`);
    for (const el of document.querySelectorAll<HTMLElement>('.settings-row-title, .settings-row-desc'))
      if (el.textContent && el.textContent.length > 12 && el.clientWidth < 90) out.push(`narrow: ${el.textContent.slice(0, 40)}`);
    return out;
  });
  expect(bad).toEqual([]);
}

test('signed out keeps the way in; Connect signs in and shows the code; both tabs work after', async ({ page, harness }) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  const opened = await captureExternal(harness);
  const phones = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'Devices that can control this Mac' }) });

  await openConnections(page, 'this-mac');
  await expect(page.getByRole('tab')).toHaveText(['Control this Mac', 'Control other devices']);
  await expect(phones).toContainText('Sign in to MoPilot and scan a code. Works with every agent.');
  await expect(phones.getByRole('switch')).toHaveCount(0);
  await expect(page.getByText('ChatGPT')).toHaveCount(0);
  await fits(page);
  await shootBoth(page, harness.app, 'connections-signed-out-this-mac');

  await page.getByRole('tab', { name: 'Control other devices' }).click();
  await expect(page.getByText('Sign in to MoPilot to run chats on them.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByText('plain@other')).toHaveCount(0);
  await fits(page);
  await shootBoth(page, harness.app, 'connections-signed-out-other');
  // the sign-in that runs says so, and Cancel ends it with no error
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Finish in your browser…')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('Sign in to MoPilot to run chats on them.')).toBeVisible();

  // an old link to the SSH tab opens Control other devices
  await page.getByRole('tab', { name: 'Control this Mac' }).click();
  await harness.app.evaluate(({ app }) => void app.emit('open-url', { preventDefault() {} }, 'mopilot://settings/connections/ssh'));
  await expect(page.getByRole('tab', { name: 'Control other devices' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('tab', { name: 'Control this Mac' }).click();
  await phones.getByRole('button', { name: 'Connect', exact: true }).click();
  const dialog = page.locator('.dialog', { hasText: 'Connect your phone' });
  const before = (await openedExternal(harness)).length;
  await dialog.getByRole('button', { name: 'Sign in to MoPilot' }).click();
  await expect.poll(async () => (await opened()).length).toBeGreaterThan(before);
  const asked = new URL((await opened()).at(-1)!);
  const back = `${asked.searchParams.get('redirect_uri')}?code=e2e&state=${asked.searchParams.get('state')}`;
  expect((await fetch(back)).ok).toBe(true);
  await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toBeVisible({ timeout: 30_000 });
  await shootBoth(page, harness.app, 'connections-qr-after-sign-in');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);

  await expect(phones.getByRole('switch', { name: 'Allow connections' })).toHaveAttribute('aria-checked', 'true');
  await expect(phones.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
  // Add shows while connections are off too, and allows them first
  await phones.getByRole('switch', { name: 'Allow connections' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(phones.getByRole('switch', { name: 'Allow connections' })).toHaveAttribute('aria-checked', 'false');
  await phones.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await fits(page);
  await shootBoth(page, harness.app, 'connections-this-mac');

  await page.getByRole('tab', { name: 'Control other devices' }).click();
  await expect(page.getByRole('button', { name: 'Add machine' })).toBeVisible({ timeout: 30_000 });
  const hosts = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'SSH hosts' }) });
  await expect(hosts.getByText('Not set up yet')).toHaveCount(2);
  await page.getByRole('button', { name: 'More for plain@other' }).click();
  await expect(page.getByRole('menuitem', { name: 'Open terminal' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Color' }).click();
  await page
    .getByRole('menuitemcheckbox', { name: 'Green' })
    .or(page.getByRole('menuitem', { name: 'Green' }))
    .click();
  await expect(hosts.locator('.ssh-host-dot')).toHaveClass(/conn-color-green/);
  await fits(page);
  await shootBoth(page, harness.app, 'connections-other');

  await hosts.locator('.settings-row', { hasText: 'me@box' }).getByRole('button', { name: 'Set up' }).click();
  const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
  await expect(sheet.getByLabel('Machine', { exact: true })).toHaveValue('me@box');
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'More for plain@other' }).click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await page.getByRole('alertdialog', { name: 'Remove plain@other?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('plain@other')).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await fits(page);
  await openSettingsSection(page, 'codex');
  await page.locator('.settings-tabs').getByText('Advanced', { exact: true }).click();
  const chatgpt = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'Control from ChatGPT' }) });
  const link = chatgpt.getByRole('switch', { name: 'Allow this computer to be controlled' });
  await link.click();
  await page.getByRole('alertdialog', { name: 'Allow devices to control this computer?' }).getByRole('button', { name: 'Allow' }).click();
  await expect(chatgpt.getByText('Add a ChatGPT device')).toBeVisible();
  await chatgpt.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'codex-control-from-chatgpt');
});
