// The two controls of Settings › Connections that only a Mac draws: Start at login, and Pair in the dialog a mopilot:// link opens (its other buttons: host-connection-links.spec.ts).
// e2e-covers: src/components/pages/settings/MobileRemoteAlwaysOn.tsx electron/app/alwaysOn.cjs src/components/pages/settings/AddByCodeDialog.tsx
// e2e-runner: nightly
import { test, expect } from './fixtures/app';
import { alwaysOn, plain, script } from './fixtures/connectionsRest';
import { fakeRelayPort, startFakeRelay } from './fixtures/fakeRelay';
import { openConnections } from './fixtures/settings';
import { sent } from './fixtures/standIpc';

test.skip(process.platform !== 'darwin', 'only a Mac has a login item here, and macOS alone delivers a link as open-url');

const port = fakeRelayPort(Number(process.env.TEST_PARALLEL_INDEX ?? 0));
let relay: Awaited<ReturnType<typeof startFakeRelay>>;
test.beforeAll(async () => {
  relay = await startFakeRelay(port);
});
test.afterAll(() => relay.stop());
test.use({
  harnesses: 'claude',
  seed: {
    userData: {
      'mopilot-auth.json': plain(
        JSON.stringify({
          refreshToken: 'fake',
          gatewayKey: 'fake',
          user: { id: 'test-user', email: 'user@example.test' },
          deviceId: 'test-device',
        }),
      ),
    },
  },
  env: {
    MOPILOT_FLAGS: 'remote.enabled=1,host.enabled=1,host.codePair=1',
    MOPILOT_PHONE_DEV: '1',
    MOPILOT_API: `http://127.0.0.1:${port}`,
    MOPILOT_RELAY_URL: `ws://127.0.0.1:${port}/v1/ws`,
  },
});

test('Start at login turns this Mac’s login item on and off, and Pair sends the code a link brought', async ({ page, harness }) => {
  await openConnections(page, 'this-mac');
  await page.getByRole('region', { name: 'Connect a device to this Mac' }).getByRole('button', { name: 'Later' }).click();
  await page.getByRole('switch', { name: 'Allow connections' }).click();
  const menuBar = page.getByRole('switch', { name: 'Keep running in the menu bar' });
  const login = page.getByRole('switch', { name: 'Start at login' });
  // what the app asks macOS for, which still gets it
  await harness.app.evaluate(({ app }) => {
    const real = app.setLoginItemSettings.bind(app);
    const asked: unknown[] = ((globalThis as any).__login = []);
    app.setLoginItemSettings = (settings) => {
      asked.push(settings?.openAtLogin);
      real(settings);
    };
  });
  const item = () =>
    harness.app.evaluate(({ app }) => ({ asked: (globalThis as any).__login as boolean[], is: app.getLoginItemSettings().openAtLogin }));
  await expect(menuBar).toHaveAttribute('aria-checked', 'false');
  await expect(login).toBeDisabled();
  await menuBar.click();
  await expect(login).toBeEnabled();
  expect((await item()).asked).toEqual([]);
  await login.click();
  await expect(login).toHaveAttribute('aria-checked', 'true');
  expect((await alwaysOn(page)).loginItem).toBe(true);
  const on = await item();
  console.log(`login item after on: ${JSON.stringify(on)}`);
  expect(on.asked.at(-1)).toBe(true);
  await login.click();
  await expect(login).toHaveAttribute('aria-checked', 'false');
  expect((await alwaysOn(page)).loginItem).toBe(false);
  const off = await item();
  console.log(`login item after off: ${JSON.stringify(off)}`);
  expect(off.is).toBe(false);

  await script(harness, 'host:addByCode', [{ value: { ok: true, id: 'x', name: 'Studio', safety: '1234 5678' } }]);
  await harness.app.evaluate(
    ({ app }, url) => void app.emit('open-url', { preventDefault() {} }, url),
    'mopilot://settings/connections/remoteControl/add?pairingCode=ABCD-EFGH',
  );
  const pairing = page.locator('.dialog', { hasText: 'Add a device' });
  await expect(pairing.locator('input.code-box').first()).toHaveValue('A');
  expect(await sent(harness, 'host:addByCode')).toEqual([]);
  await pairing.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(pairing.getByRole('group', { name: 'Safety number' })).toHaveText('1234 5678');
  expect((await sent(harness, 'host:addByCode')).map((args) => args[0])).toEqual(['ABCDEFGH']);
  await pairing.getByRole('button', { name: 'Done' }).click();
  await expect(pairing).toHaveCount(0);
});
