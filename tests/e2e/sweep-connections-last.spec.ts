// The controls of Settings › Connections and › Connectors that only unit tests had pressed: Add a device in a second window, with a phone that cannot pair, a relay that turns this Mac away and codes nobody takes; the question before another Mac controls this one and the reset of its key; each service's Connect; an MCP server's headers, and its list read again.
// e2e-covers: src/components/pages/settings/ConnectPhone.tsx src/components/pages/settings/ComputerCodePane.tsx src/components/pages/settings/AllowSheet.tsx src/components/pages/settings/ResetApproval.tsx src/components/pages/settings/ConnectDialog.tsx src/components/pages/settings/CodeHostConnections.tsx src/components/pages/settings/LinearConnection.tsx src/components/pages/settings/McpServerAdd.tsx src/components/pages/settings/McpServers.tsx electron/remote/settingsPairing.cjs
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { REFUSAL_TEXT } from '../../shared/remote/relayRefusal.mjs';
import { test, expect, type Harness } from './fixtures/app';
import { startHeadersMcp, startServices } from './fixtures/connectionsLast';
import { plain, remote, script } from './fixtures/connectionsRest';
import { fakeRelayPort, startFakeRelay } from './fixtures/fakeRelay';
import { NO_HOST_HERE } from './fixtures/fakeSsh';
import { openConnections, openSettingsSection } from './fixtures/settings';
import { sent, stand } from './fixtures/standIpc';

test.skip(process.platform === 'win32', NO_HOST_HERE);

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

const SLOW = { timeout: 30_000 };

/** Add a device in `window`, open on its phone side. */
async function addDevice(window: Page) {
  await openConnections(window, 'this-mac');
  const phones = window.locator('.settings-group', { has: window.getByRole('heading', { name: 'Devices that can control this Mac' }) });
  const add = phones.getByRole('button', { name: 'Add', exact: true });
  const allowed = phones.getByRole('switch', { name: 'Allow connections' });
  await expect(allowed).toBeVisible();
  if ((await allowed.getAttribute('aria-checked')) === 'false') {
    await window.getByRole('region', { name: 'Connect a device to this Mac' }).getByRole('button', { name: 'Later' }).click();
    await allowed.click();
    // the switches that need connections on come with them, on the page that is open
    await expect(window.getByRole('switch', { name: 'Keep running in the menu bar' })).toBeVisible();
  }
  await add.click();
  const dialog = window.locator('.dialog', { hasText: 'Add a device' });
  return {
    add,
    dialog,
    qr: dialog.getByRole('img', { name: 'Pairing QR code' }),
    elsewhere: dialog.getByText('Pairing is open in another window.'),
    press: (name: string) => dialog.getByRole('button', { name, exact: true }).click(),
  };
}

test('Add a device, Phone: another window, a phone that cannot pair, a relay that turns this Mac away, and codes nobody takes', async ({
  page,
  harness,
}) => {
  test.setTimeout(240_000);
  const here = await addDevice(page);
  await expect(here.qr).toBeVisible(SLOW);

  await test.step('the code moves to the window that asks for it, and back', async () => {
    const opened = harness.app.waitForEvent('window');
    await harness.app.evaluate(({ Menu }) => {
      for (const top of Menu.getApplicationMenu()!.items) top.submenu?.items.find((i) => i.label === 'New Window')?.click();
    });
    const window = await opened;
    const there = await addDevice(window);
    await expect(there.elsewhere).toBeVisible(SLOW);
    await there.press('Show here');
    await expect(there.qr).toBeVisible(SLOW);
    await expect(here.elsewhere).toBeVisible(SLOW);
    await expect(here.qr).toHaveCount(0);
    await here.press('Show here');
    await expect(here.qr).toBeVisible(SLOW);
    await expect(there.elsewhere).toBeVisible(SLOW);
    await window.close();
    await expect(here.qr).toBeVisible();
  });

  const code = async () => (await remote(page)).pairing?.qr as string | null | undefined;
  const scan = async (how?: { broken: boolean }) => {
    await expect.poll(code, SLOW).toBeTruthy();
    await relay.scan((await code())!, 'Test phone', how);
  };

  await test.step('a phone this Mac refuses: Try again shows a new code', async () => {
    const before = await code();
    await scan({ broken: true });
    await expect(here.dialog.getByText("Couldn't pair that phone.")).toBeVisible(SLOW);
    await here.press('Try again');
    await expect(here.qr).toBeVisible(SLOW);
    expect(await code()).not.toBe(before);
  });

  await test.step('a full relay says so; Close leaves, and the code is back once this Mac is let in', async () => {
    relay.refuse(4503);
    await expect(here.dialog.getByRole('alert')).toHaveText(REFUSAL_TEXT.capacity, SLOW);
    await expect(here.qr).toHaveCount(0);
    await here.dialog.locator('.acct-dialog-actions').getByRole('button', { name: 'Close' }).click();
    await expect(here.dialog).toHaveCount(0);
    relay.refuse(null);
    await here.add.click();
    await expect(here.qr).toBeVisible({ timeout: 60_000 });
  });

  await test.step('after enough codes it stops, and Show code makes one', async () => {
    const over = here.dialog.getByText('The code timed out.');
    // a declined phone ends a code as its two minutes running out do; the test's own time bounds the codes
    while (!(await over.isVisible())) {
      await scan();
      await expect(here.dialog.getByText('Connect Test phone?')).toBeVisible(SLOW);
      await here.press('Decline');
      await expect(over.or(here.qr)).toBeVisible(SLOW);
    }
    await expect(over).toBeVisible();
    await here.press('Show code');
    await expect(here.dialog.getByRole('alert').or(here.qr)).toBeVisible(SLOW);
    await expect(here.dialog.getByRole('alert')).toHaveCount(0);
    expect(await code()).toBeTruthy();
    expect((await remote(page)).devices).toEqual([]);
  });

  await test.step('turning connections off puts their switches away', async () => {
    await page.keyboard.press('Escape');
    await expect(here.dialog).toHaveCount(0);
    await page.getByRole('switch', { name: 'Allow connections' }).click();
    const sure = page.getByRole('alertdialog', { name: 'Turn off connections?' });
    await sure.getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect.poll(async () => (await remote(page)).enabled).toBe(false);
    await expect(page.getByRole('switch', { name: 'Keep running in the menu bar' })).toHaveCount(0);
  });
});

test('Add a device, Computer: the set-up and the reset of its approval key, and the question before another Mac controls this one', async ({
  page,
  harness,
}) => {
  test.setTimeout(120_000);
  const offers = ['ABCD-EFGH', 'JKMN-PQRS', 'TUVW-XYZ2'].map((code, i) => ({
    offerId: `r_${'abc'[i].repeat(22)}`,
    code,
    expiresAt: Date.now() + 600_000,
  }));
  const refused = (code: string) => ({ error: { code } });
  // this runner has no Mac's approval key and no second Mac: main's answers and the other Mac's steps are played here
  const hasKey = (available: boolean) =>
    stand(harness, {
      'codePair:status': {
        approval: available ? { available, weak: true } : { available, reason: 'no_approval_helper' },
        connections: true,
        offers: [],
      },
    });
  await hasKey(false);
  await stand(harness, { 'codePair:deny': { accepted: false }, 'codePair:cancel': { cancelled: true } });
  await script(harness, 'codePair:offer', offers);
  const step = (e: object) =>
    harness.app.evaluate(({ BrowserWindow }, e) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('codePair:event', e);
    }, e);
  const asks = (i: number) =>
    step({ offerId: offers[i].offerId, phase: 'confirm', name: 'Ann’s “Studio”', safety: '1234 5678', expiresInMs: 120_000 });
  const answered = async (channel: string) => (await sent(harness, channel)).map((args) => (args[1] as { offerId: string }).offerId);

  const { dialog, press } = await addDevice(page);
  await dialog.getByRole('tab', { name: 'Computer' }).click();
  const code = dialog.getByRole('group', { name: "This Mac's code" });

  await test.step('a set-up whose key was not kept: Cancel resets nothing, a refused reset says why, a finished one lets it be set up', async () => {
    await script(harness, 'codePair:setup', [refused('approval_out_of_sync'), { enrolled: true, weak: true }]);
    await script(harness, 'codePair:resetApproval', [refused('busy'), { reset: true, controllers: 0 }]);
    await press('Set up');
    const problem = dialog.getByRole('alert');
    await expect(problem).toHaveText('This Mac’s Host and its approval key don’t match. Reset pairing approval, then set it up again.');
    const question = page.getByRole('alertdialog', { name: 'Reset pairing approval?' });
    await press('Reset pairing approval');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(await sent(harness, 'codePair:resetApproval')).toEqual([]);
    await press('Reset pairing approval');
    await question.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(problem).toHaveText('A code or a set-up is open on this Mac. Close it, then reset again.');
    await press('Reset pairing approval');
    await question.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.getByText('Pairing approval reset. No paired Macs were removed.').first()).toBeVisible();
    await expect(problem).toHaveCount(0);
    await hasKey(true);
    await press('Set up');
    await expect(code).toHaveText(offers[0].code);
  });

  const sheet = page.getByRole('alertdialog', { name: /^Allow the device named/ });
  await test.step('Don’t allow, by its button and by Escape: that offer is refused and the dialog stays', async () => {
    for (const [i, leave] of ['Enter', 'Escape'].entries()) {
      await asks(i);
      await expect(sheet).toContainText("Allow the device named “Ann’s 'Studio'” to control this Mac?");
      await expect(sheet.getByRole('group', { name: 'Safety number' })).toHaveText('1234 5678');
      await expect(sheet).toContainText('This Mac has no Secure Enclave, so approval uses a software key.');
      await expect(sheet.getByRole('button', { name: 'Don’t allow' })).toBeFocused();
      await page.keyboard.press(leave);
      await expect(sheet).toHaveCount(0);
      expect(await answered('codePair:deny')).toEqual(offers.slice(0, i + 1).map((o) => o.offerId));
      await step({ offerId: offers[i].offerId, phase: 'denied' });
      await expect(dialog).toContainText('Not allowed. Make a new code to try again.');
      await press('New code');
      await expect(code).toHaveText(offers[i + 1].code);
    }
  });

  await test.step('Allow: a cancelled system prompt keeps the question; the next Allow answers it', async () => {
    await script(harness, 'codePair:allow', [refused('not_approved'), { accepted: true, fingerprint: 'ab' }]);
    await asks(2);
    const allow = sheet.getByRole('button', { name: 'Allow', exact: true });
    await allow.click();
    await expect(sheet.getByRole('alert')).toHaveText('Not allowed yet: the Touch ID or password prompt was cancelled.');
    await allow.click();
    await expect(sheet).toHaveCount(0);
    expect(await answered('codePair:allow')).toEqual([offers[2].offerId, offers[2].offerId]);
    await step({ offerId: offers[2].offerId, phase: 'done' });
    await expect(dialog).toContainText('Added. It can control this Mac now.');
    await expect(dialog.getByRole('button', { name: 'New code' })).toHaveCount(0);
  });
});

test('Connectors: every service connects with a token it accepts, an MCP server gets its headers, and a list that could not be read is read again', async ({
  page,
  harness,
}) => {
  test.setTimeout(120_000);
  const services = await startServices();
  const headed = await startHeadersMcp();
  try {
    await services.reroute(harness);
    await openConnections(page);
    await openSettingsSection(page, 'connectors');
    await connects(page, 'Linear', { 'Personal API key': 'lin_api_' }, 'Linear refused the API key', 'Lin');
    const linear = await page.evaluate(() => (window as any).native.linear.status());
    expect(linear).toMatchObject({ connected: true, name: 'Lin' });
    const bitbucket = { 'Atlassian account email': 'bea@example.test', 'Bitbucket API token': '' };
    await connects(page, 'Bitbucket', bitbucket, 'Bitbucket refused that email and API token', 'Bea · bitbucket.org');
    const azure = { 'Azure DevOps organization': 'contoso', 'Personal access token': '' };
    await connects(page, 'Azure DevOps', azure, 'Azure DevOps didn’t accept that token for contoso', 'Azu · dev.azure.com/contoso');
    const gitea = { 'Gitea or Forgejo host': 'codeberg.org', 'Access token': '' };
    await connects(page, 'Gitea', gitea, 'codeberg.org refused that access token', 'Cody · codeberg.org');
    const kept = await page.evaluate(() => (window as any).native.codeHosts.list());
    expect(kept.map((a: any) => [a.key, a.name, a.last4]).sort()).toEqual([
      ['bitbucket.org', 'Bea', 'good'],
      ['codeberg.org', 'Cody', 'good'],
      ['dev.azure.com/contoso', 'Azu', 'good'],
    ]);
    // each service was asked with what was typed: the refused token, then the accepted one
    expect(services.asked).toHaveLength(8);
    expect(services.asked.slice(2)).toEqual([
      '/api.bitbucket.org/2.0/user bea@example.test:wrong',
      `/api.bitbucket.org/2.0/user bea@example.test:${GOOD}`,
      '/dev.azure.com/contoso/_apis/connectionData :wrong',
      `/dev.azure.com/contoso/_apis/connectionData :${GOOD}`,
      '/codeberg.org/api/v1/user token wrong',
      `/codeberg.org/api/v1/user token ${GOOD}`,
    ]);
    await mcpHeadersAndList(page, harness, headed);
  } finally {
    for (const { server } of [services, headed]) {
      server.closeAllConnections();
      server.close();
    }
  }
});

/** What the services take: long enough for a Linear key, once its own prefix is before it. */
const GOOD = 'good'.repeat(6);

/** Connects `name` with a token it refuses, which keeps the dialog and what was typed, then with one it takes. */
async function connects(page: Page, name: string, typed: Record<string, string>, refusal: string, row: string) {
  await page.getByRole('button', { name: `Connect ${name}`, exact: true }).click();
  const dialog = page.locator('.dialog', { hasText: `Connect ${name}` });
  const connect = dialog.getByRole('button', { name: 'Connect', exact: true });
  await expect(connect).toBeDisabled();
  // the token is the last field, its value here only what must come before it
  const [[label, before], ...rest] = Object.entries(typed).reverse();
  for (const [field, value] of rest) await dialog.getByLabel(field, { exact: true }).fill(value);
  const token = dialog.getByLabel(label, { exact: true });
  await token.fill(before ? `${before}${'wrong'.repeat(5)}` : 'wrong');
  await connect.click();
  await expect(dialog.getByRole('alert')).toContainText(refusal);
  for (const [field, value] of rest) await expect(dialog.getByLabel(field, { exact: true })).toHaveValue(value);
  await expect(page.getByRole('button', { name: `Disconnect ${name}` })).toHaveCount(0);
  await token.fill(`${before}${GOOD}`);
  await connect.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`Connected to ${name} as ${row.split(' · ')[0]}`).first()).toBeVisible();
  await expect(page.locator('.settings-row', { hasText: row })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^Disconnect ${name}\\b`) })).toBeVisible();
}

/** An MCP server added by its address with two headers, then the list failing once. */
async function mcpHeadersAndList(page: Page, harness: Harness, headed: Awaited<ReturnType<typeof startHeadersMcp>>) {
  const mcp = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'MCP servers' }) });
  const panel = page.getByRole('group', { name: 'Add an MCP server' });
  const row = page.locator('.mcp-server', { hasText: 'Headed' });
  await mcp.getByRole('button', { name: 'Add', exact: true }).first().click();
  await panel.getByRole('button', { name: 'Address', exact: true }).click();
  await panel.getByLabel('Name').fill('Headed');
  await panel.getByLabel('Address').fill(headed.url);
  const headers = panel.getByRole('textbox', { name: 'Headers' });
  const go = panel.getByRole('button', { name: 'Add', exact: true });
  await headers.fill('X-Team: core\nno colon here');
  await expect(panel.getByRole('status')).toHaveText('Line 2 is not Name: value');
  await expect(go).toBeDisabled();
  await headers.fill('X-Team: core\nX-Trace: on');
  await go.click();
  await expect(row).toContainText('On, 1 tool', SLOW);
  expect(headed.sent.length).toBeGreaterThan(0);
  for (const h of headed.sent) expect(h).toMatchObject({ 'x-team': 'core', 'x-trace': 'on' });

  await openSettingsSection(page, 'connections');
  await script(harness, 'gateway:list', [{ ok: false, error: 'The list is busy' }]);
  await openSettingsSection(page, 'connectors');
  const problem = mcp.getByRole('alert');
  await expect(problem).toContainText('The list is busy');
  await expect(row).toHaveCount(0);
  await problem.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toHaveCount(0);
  await expect(row).toContainText('On, 1 tool', SLOW);
}
