// Settings → Connections → Control this Mac on a first run (#5576 rows 3, 5 and 6): the intro card's three lines, Get started opening the one Add a device dialog, its phone QR, and the Computer side. A fake relay and a signed-in fake account. Both themes.
// e2e-covers: src/components/pages/settings/ConnectIntro.tsx src/components/pages/settings/ConnectPhone.tsx src/components/pages/settings/PairingQr.tsx src/components/pages/settings/MobileRemote.tsx
import { test, expect } from './fixtures/app';
import { fakeRelayPort, startFakeRelay } from './fixtures/fakeRelay';
import { openConnections } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const account = {
  v: 1,
  enc: 'plain',
  data: Buffer.from(
    JSON.stringify({
      refreshToken: 'fake',
      gatewayKey: 'fake',
      user: { id: 'test-user', email: 'user@example.test' },
      deviceId: 'test-device',
    }),
  ).toString('base64'),
};
const port = fakeRelayPort(Number(process.env.TEST_PARALLEL_INDEX ?? 0));
let relay: Awaited<ReturnType<typeof startFakeRelay>>;
test.beforeAll(async () => {
  relay = await startFakeRelay(port);
});
test.afterAll(() => relay.stop());
test.use({
  harnesses: 'codex',
  seed: { uiState: SYSTEM_THEME, userData: { 'mopilot-auth.json': account } },
  env: {
    MOPILOT_FLAGS: 'remote.enabled=1,host.codePair=1',
    MOPILOT_PHONE_DEV: '1',
    MOPILOT_API: `http://127.0.0.1:${port}`,
    MOPILOT_RELAY_URL: `ws://127.0.0.1:${port}/v1/ws`,
  },
});

test('the intro card leads into Add a device: the phone code, then this Mac’s code for a computer', async ({ page, harness }) => {
  await openConnections(page, 'this-mac');
  const intro = page.getByRole('region', { name: 'Connect a device to this Mac' });
  await expect(intro.getByRole('listitem')).toHaveText(['Pick up where you left off', 'Start something new', 'Stay in the loop']);
  await shootBoth(page, harness.app, 'settings-connect-intro');
  await intro.getByRole('button', { name: 'Get started' }).click();
  const dialog = page.locator('.dialog', { hasText: 'Add a device' });
  await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole('tab', { name: 'Phone' })).toHaveAttribute('aria-selected', 'true');
  await shootBoth(page, harness.app, 'add-device-phone');
  await dialog.getByRole('button', { name: 'Show QR code fullscreen' }).click();
  const full = page.getByRole('dialog', { name: 'Pairing QR code' });
  await expect(full.getByRole('img')).toBeVisible();
  await shootBoth(page, harness.app, 'add-device-fullscreen');
  // Escape leaves only the full view
  await page.keyboard.press('Escape');
  await expect(full).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Refresh' })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Computer' }).click();
  await expect(dialog.getByRole('img', { name: 'Pairing QR code' })).toHaveCount(0);
  // this runner has no approval helper or Host of its own: the pane says what it needs, whichever that is
  await expect(dialog.locator('.code-sheet')).not.toContainText('Making a code…', { timeout: 30_000 });
  await shootBoth(page, harness.app, 'add-device-computer');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(intro).toHaveCount(0);
});
