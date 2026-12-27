// The controls of Settings › Connections (not the machines') and Settings › Connectors that no other spec presses: each press is checked where it lands. A fake relay, fake ssh, a Jira and an OAuth server on 127.0.0.1; scripted answers only where a second Mac or a Mac's approval key would be needed.
// e2e-covers: src/components/pages/settings/MobileRemote.tsx src/components/pages/settings/ConnectPhone.tsx src/components/pages/settings/ComputerCodePane.tsx src/components/pages/settings/AddByCodeDialog.tsx src/components/pages/settings/Connections.tsx src/components/pages/settings/ConsequenceConfirm.tsx src/components/pages/settings/Integrations.tsx src/components/pages/settings/ConnectDialog.tsx src/components/pages/settings/McpServerAdd.tsx src/components/pages/settings/McpServerImport.tsx src/components/pages/settings/McpServerRow.tsx
// e2e-runner: nightly
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { account, alwaysOn, clipboard, flakyServer, NOTES, plain, remote, running, script, startJira } from './fixtures/connectionsRest';
import { mcpControls } from './fixtures/connectionsRestMcp';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { fakeRelayPort, startFakeRelay } from './fixtures/fakeRelay';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { withPath } from './fixtures/nodeCommand';
import { openConnections, openSettingsSection } from './fixtures/settings';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-rest-e2e-')));
// where an SSH address is answered by nothing: ssh connects, waits for a greeting and stays up
const SILENT = 39600 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const silent = net.createServer(() => {});
const port = fakeRelayPort(Number(process.env.TEST_PARALLEL_INDEX ?? 0));
let relay: Awaited<ReturnType<typeof startFakeRelay>>;
test.beforeAll(async () => {
  relay = await startFakeRelay(port, { signIn: true });
  await new Promise<void>((done) => silent.listen(SILENT, '127.0.0.1', done));
});
test.afterAll(async () => {
  relay.stop();
  silent.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});
const { flaky, flag } = flakyServer(ROOT);
const relayEnv = { MOPILOT_API: `http://127.0.0.1:${port}`, MOPILOT_RELAY_URL: `ws://127.0.0.1:${port}/v1/ws` };
test.describe('signed in', () => {
  test.use({
    harnesses: 'claude',
    shellPath: [FAKE_SSH_BIN],
    seed: {
      uiState: { prefs: { sshHosts: [`plain@127.0.0.1:${SILENT}`] } },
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
      MOPILOT_FLAGS: 'remote.enabled=1,host.enabled=1,host.codePair=1,phone.lockScreenTriage=1',
      MOPILOT_PHONE_DEV: '1',
      PATH: withPath([FAKE_SSH_BIN]),
      ...relayEnv,
    },
  });

  test('Control this Mac and Control other devices: every remaining control does what it says', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await openConnections(page, 'this-mac');
    const phones = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'Devices that can control this Mac' }) });
    const toggle = phones.getByRole('switch', { name: 'Allow connections' });
    const intro = page.getByRole('region', { name: 'Connect a device to this Mac' });
    await intro.getByRole('button', { name: 'Later' }).click();
    await expect(intro).toHaveCount(0);

    // the tabs by keyboard; the card stays away
    for (const name of ['Control other devices', 'Control this Mac']) {
      await page.getByRole('tab', { name }).press('Enter');
      await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    }
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(intro).toHaveCount(0);
    await toggle.press('Space');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await remote(page)).enabled).toBe(true);

    // the question before turning off: Escape and Cancel change nothing, stay on the page, and give the keyboard back
    const ask = page.getByRole('alertdialog', { name: 'Turn off connections?' });
    for (const leave of ['Escape', 'Enter']) {
      await toggle.press('Enter');
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.keyboard.press(leave);
      await expect(ask).toHaveCount(0);
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
    }

    // Add, by keyboard: the dialog, its code, a new code, the full view
    const add = phones.getByRole('button', { name: 'Add', exact: true });
    const dialog = page.locator('.dialog', { hasText: 'Add a device' });
    const qr = dialog.getByRole('img', { name: 'Pairing QR code' });
    await add.press('Enter');
    await expect(qr).toBeVisible({ timeout: 30_000 });
    const copy = dialog.getByRole('button', { name: 'Copy code' });
    await copy.click();
    await expect.poll(() => clipboard(harness)).toContain('"code"');
    const first = await clipboard(harness);
    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect
      .poll(async () => {
        if (await copy.isVisible()) await copy.click();
        return clipboard(harness);
      })
      .not.toBe(first);
    const big = dialog.getByRole('button', { name: 'Show QR code fullscreen' });
    const full = page.getByRole('dialog', { name: 'Pairing QR code' });
    await big.click();
    await full.getByRole('button', { name: 'Close fullscreen QR code' }).click();
    await expect(full).toHaveCount(0);
    await expect(big).toBeFocused();
    await big.click();
    await full.click({ position: { x: 5, y: 5 } });
    await expect(full).toHaveCount(0);
    await expect(dialog).toBeVisible();

    // Computer: this runner cannot ask for approval; the rest of the pane is answered by script, as a Mac would
    await script(harness, 'codePair:status', [
      { approval: { available: false, reason: 'unsupported_platform' } },
      { approval: { available: false, reason: 'no_approval_helper' } },
      { approval: { available: true } },
      { approval: { available: true } },
    ]);
    await dialog.getByRole('tab', { name: 'Computer' }).press('Enter');
    await expect(dialog.getByRole('tab', { name: 'Computer' })).toHaveAttribute('aria-selected', 'true');
    const again = dialog.getByRole('button', { name: 'Try again' });
    await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await again.click();
    await script(harness, 'codePair:setup', [{}]);
    const offer = (code: string, ms: number) => ({ offerId: `r_${'a'.repeat(22)}`, code, expiresAt: Date.now() + ms });
    await script(harness, 'codePair:offer', [offer('ABCD-EFGH', 4000), offer('JKMN-PQRS', 120_000)]);
    await dialog.getByRole('button', { name: 'Set up' }).click();
    const code = dialog.getByRole('group', { name: "This Mac's code" });
    await expect(code).toHaveText('ABCD-EFGH');
    await dialog.getByRole('button', { name: 'New code' }).click({ timeout: 15_000 });
    await expect(code).toHaveText('JKMN-PQRS');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();

    // a code that cannot be made says why, and Try again makes one
    await script(harness, 'remoteSettings:begin', [null]);
    await add.click();
    await expect(dialog.getByRole('alert')).toContainText('Scripted failure', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(qr).toBeVisible({ timeout: 30_000 });
    // switched off elsewhere while the dialog is open
    await page.evaluate(() => (window as any).native.remoteSettings.setEnabled(false));
    await expect(dialog.getByText('Phone access is off.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Turn on' }).click();
    await expect(qr).toBeVisible({ timeout: 30_000 });

    // a phone scans and is declined; another scan is accepted
    const scan = async () => {
      await harness.app.evaluate(({ clipboard }) => clipboard.writeText(''));
      await copy.click();
      await expect.poll(() => clipboard(harness)).toContain('"code"');
      await relay.scan(await clipboard(harness), 'Test phone');
      await expect(dialog.getByText('Connect Test phone?')).toBeVisible({ timeout: 20_000 });
    };
    await scan();
    await dialog.getByRole('button', { name: 'Decline' }).click();
    await expect(qr).toBeVisible({ timeout: 30_000 });
    expect((await remote(page)).devices).toEqual([]);
    await scan();
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    const device = async () => (await remote(page)).devices[0];
    await expect.poll(async () => (await device())?.name).toBe('Test phone');

    // the phone's row
    const rename = phones.getByRole('button', { name: 'Rename' });
    const field = phones.getByRole('textbox', { name: 'Name for Test phone' });
    await rename.click();
    await field.fill('Lost');
    await field.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(toggle).toBeVisible();
    await rename.click();
    await field.fill('Lost');
    await phones.getByRole('button', { name: 'Cancel' }).click();
    await expect(field).toHaveCount(0);
    expect((await device()).name).toBe('Test phone');
    // a change main refuses says so, and Refresh clears the line
    await script(harness, 'remoteSettings:rename', [false]);
    await rename.click();
    await field.fill('Refused');
    await field.press('Enter');
    await expect(phones.getByRole('alert')).toContainText('This phone connection changed.');
    await phones.getByRole('button', { name: 'Refresh' }).click();
    await expect(phones.getByRole('alert')).toHaveCount(0);
    await field.fill('Work phone');
    await field.press('Enter');
    await expect.poll(async () => (await device()).name).toBe('Work phone');

    const mirror = phones.getByRole('switch', { name: 'Terminal and screen for Work phone' });
    const was = (await device()).mirrors;
    await mirror.click();
    await expect.poll(async () => (await device()).mirrors).toBe(!was);
    await expect(mirror).toHaveAttribute('aria-checked', String(!was));
    for (const [name, key] of [
      ['Notification details on this phone', 'pushDetails'],
      ['Allow from Lock Screen', 'lockAllow'],
    ]) {
      await phones.getByRole('switch', { name: `${name} for Work phone` }).click();
      await expect.poll(async () => (await device())[key]).toBe(true);
    }

    // Other settings, which the first pairing turned on
    for (const [name, key] of [
      ['Keep this Mac awake', 'preventSleep'],
      ['Keep running in the menu bar', 'keepRunning'],
    ]) {
      const sw = page.getByRole('switch', { name });
      await expect(sw).toHaveAttribute('aria-checked', 'true');
      await sw.click();
      await expect.poll(async () => (await alwaysOn(page))[key]).toBe(false);
      await expect(sw).toHaveAttribute('aria-checked', 'false');
    }

    const revoke = phones.getByRole('button', { name: 'Revoke access for Work phone' });
    const sure = page.getByRole('alertdialog', { name: 'Revoke access for Work phone?' });
    await revoke.click();
    await sure.getByRole('button', { name: 'Cancel' }).click();
    await expect(revoke).toBeFocused();
    await revoke.click();
    await sure.getByRole('button', { name: 'Revoke access' }).click();
    await expect(revoke).toHaveCount(0);
    await expect.poll(async () => (await remote(page)).devices.filter((d: any) => !d.retired).length).toBe(0);

    // Control other devices: Add machine takes a code
    await page.getByRole('tab', { name: 'Control other devices' }).click();
    const addMachine = page.getByRole('button', { name: 'Add machine' });
    await addMachine.click({ timeout: 30_000 });
    const boxes = dialog.locator('input.code-box');
    await expect(boxes.first()).toBeFocused();
    await page.keyboard.type('O');
    await expect(dialog.getByText('Codes don’t use O, I, L, 0 or 1.')).toBeVisible();
    await page.keyboard.type('AB');
    await expect(boxes.nth(2)).toBeFocused();
    await page.keyboard.press('Backspace');
    await expect(boxes.nth(1)).toBeFocused();
    await expect(boxes.nth(1)).toHaveValue('');
    const failed = (id: string, label: string) => ({ ok: false, code: 'failed', cause: `Not paired: ${id}`, fix: { id, label } });
    await script(harness, 'host:addByCode', [
      { value: failed('retry', 'Try again') },
      { value: failed('new-code', 'Enter a new code') },
      { value: { ok: true, id: 'x', name: 'Studio', safety: '1234 5678' } },
    ]);
    // pasted as the clipboard hands it over: this runner has no native paste for a synthetic key
    await boxes.nth(1).evaluate((box) => {
      const data = new DataTransfer();
      data.setData('text', 'abcd-efgh');
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(dialog.getByRole('alert')).toHaveText('Not paired: retry');
    await expect(boxes.first()).toHaveValue('A');
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Not paired: new-code');
    await dialog.getByRole('button', { name: 'Enter a new code' }).click();
    await expect(boxes.first()).toBeFocused();
    await expect(boxes.first()).toHaveValue('');
    await page.keyboard.type('JKMNPQRS');
    await expect(dialog.getByRole('group', { name: 'Safety number' })).toHaveText('1234 5678');
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(addMachine).toBeFocused();
    await addMachine.click();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await addMachine.click();
    await dialog.getByRole('button', { name: 'Or connect over SSH' }).click();
    const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
    await expect(sheet.getByLabel('Machine', { exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(sheet).toHaveCount(0);

    // the saved address's menu: a color and none again, then Open terminal, which runs ssh to it
    const more = page.getByRole('button', { name: `More for plain@127.0.0.1:${SILENT}` });
    const color = async (name: string) => {
      await more.click();
      await page.getByRole('menuitem', { name: 'Color' }).click();
      await page.getByRole('menuitemcheckbox', { name }).or(page.getByRole('menuitem', { name })).click();
    };
    await color('Green');
    await expect(page.locator('.ssh-host-dot')).toHaveClass(/conn-color-green/);
    await color('None');
    await expect(page.locator('.ssh-host-dot')).toHaveCount(0);
    await more.click();
    await page.getByRole('menuitem', { name: 'Open terminal' }).click();
    // an address nothing answers: ssh stays connecting, in a terminal tab of its own
    await expect(page.locator('[data-term-tab]')).toHaveAttribute('aria-label', /plain@127/);
    await expect.poll(() => running('plain@127.0.0.1')).toContain(`ssh -p ${SILENT} -- plain@127.0.0.1`);
  });
});

test.describe('signed out, without machines', () => {
  let userData = '';
  test.use({
    harnesses: 'claude',
    seed: {
      userData: {
        'linear/linear-key': plain(`lin_api_${createHash('sha256').update('e2e').digest('hex').slice(0, 40)}`),
        'code-hosts/bitbucket.org.token': account('bitbucket', 'bitbucket.org', 'Bea'),
        'code-hosts/codeberg.org.token': account('gitea', 'codeberg.org', 'Cody'),
      },
      files: (d) => {
        userData = d.userData;
        fs.writeFileSync(
          path.join(d.claudeHome, '.claude.json'),
          JSON.stringify({ mcpServers: { imported: { command: 'node', args: [NOTES] } } }),
        );
      },
    },
    env: {
      MOPILOT_FLAGS: 'remote.enabled=1,host.enabled=0',
      MOPILOT_PHONE_DEV: '1',
      // the Jira above signs its own certificate; the token stands in for a gh login
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
      GITHUB_PERSONAL_ACCESS_TOKEN: 'not-a-token',
      ...relayEnv,
    },
  });

  test('the phone sign-in, the SSH hosts and Connectors: every remaining control does what it says', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await captureExternal(harness);
    const saved = (file: string) => fs.existsSync(path.join(userData, file));
    const toast = (text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

    await openConnections(page, 'this-mac');
    const connect = page.getByRole('button', { name: 'Connect', exact: true });
    await connect.press('Enter');
    const phone = page.locator('.dialog', { hasText: 'Connect your phone' });
    await phone.getByRole('button', { name: 'Sign in to MoPilot' }).click();
    await phone.getByRole('button', { name: 'Cancel' }).click();
    await expect(phone.getByRole('button', { name: 'Sign in to MoPilot' })).toBeVisible();
    await expect(phone.getByRole('alert')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(phone).toHaveCount(0);
    await expect(connect).toBeFocused();

    // SSH hosts where there are no machines
    await page.getByRole('tab', { name: 'Control other devices' }).click();
    const hosts = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'SSH hosts' }) });
    const addHost = hosts.getByRole('button', { name: 'Add', exact: true });
    const host = hosts.locator('input[placeholder="user@example.com"]');
    await addHost.click();
    await expect(host).toBeFocused();
    await host.press('Escape');
    await expect(host).toHaveCount(0);
    await expect(addHost).toBeFocused();
    await addHost.click();
    await hosts.getByRole('button', { name: 'Cancel' }).click();
    await expect(host).toHaveCount(0);
    await addHost.click();
    await host.fill('-bad');
    await host.press('Enter');
    await toast('Enter a host like user@example.com');
    await host.fill('me@127.0.0.1');
    await hosts.getByRole('button', { name: 'Port, identity file, color' }).click();
    await hosts.getByLabel('Port', { exact: true }).fill('99999');
    await hosts.getByLabel('Port', { exact: true }).press('Enter');
    await toast('Enter a port from 1 to 65535, in one place');
    await hosts.getByLabel('Port', { exact: true }).fill(String(SILENT));
    await hosts.getByLabel('Identity file', { exact: true }).fill('/nowhere/key');
    await hosts.getByRole('radio', { name: 'Blue' }).click();
    await hosts.getByRole('button', { name: 'Save' }).click();
    await expect(hosts.locator('.settings-row', { hasText: `me@127.0.0.1:${SILENT}` }).locator('.ssh-host-dot')).toHaveClass(
      /conn-color-blue/,
    );
    await hosts.locator('.settings-row', { hasText: 'Add another host' }).getByRole('button', { name: 'Add' }).click();
    await host.fill('two@other.invalid');
    await host.press('Enter');
    const more = hosts.getByRole('button', { name: 'More for two@other.invalid' });
    await expect(more).toBeVisible();
    const sure = page.getByRole('alertdialog', { name: 'Remove two@other.invalid?' });
    for (const leave of ['Escape', 'Enter']) {
      await more.click();
      await page.getByRole('menuitem', { name: 'Remove' }).click();
      await expect(sure.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.keyboard.press(leave);
      await expect(sure).toHaveCount(0);
      await expect(more).toBeVisible();
    }
    await more.click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await sure.getByRole('button', { name: 'Remove' }).click();
    await expect(more).toHaveCount(0);
    await hosts.getByRole('button', { name: 'Open terminal' }).click();
    await expect(page.locator('[data-term-tab]')).toHaveAttribute('aria-label', /me@127/);
    await expect.poll(() => running('me@127.0.0.1')).toContain(`ssh -p ${SILENT} -i /nowhere/key -- me@127.0.0.1`);

    // Connectors: a service that cannot be read keeps its row
    await openConnections(page, 'other');
    await script(harness, 'linear:status', [null]);
    await script(harness, 'plugins:builtinList', [null]);
    await openSettingsSection(page, 'connectors');
    for (const name of ['GitHub', 'Linear']) {
      const retry = page.getByRole('button', { name: `Try again: ${name}` });
      await retry.click();
      await expect(retry).toHaveCount(0);
    }

    // GitHub downloads its server on the first switch on
    const github = page.getByRole('switch', { name: 'GitHub' });
    await github.click();
    await expect(github).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
    await expect(github).not.toHaveAttribute('aria-disabled', 'true', { timeout: 60_000 });
    await github.press('Space');
    await expect(github).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 });

    // Disconnect asks first: every way out keeps the connection
    const linear = page.getByRole('button', { name: 'Disconnect Linear' });
    const question = page.getByRole('dialog', { name: 'Disconnect Linear?' });
    await linear.press('Enter');
    await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(linear).toBeFocused();
    await linear.click();
    await question.getByRole('button', { name: 'Close dialog' }).click();
    await expect(question).toHaveCount(0);
    await linear.click();
    await page.mouse.click(5, 5);
    await expect(question).toHaveCount(0);
    expect(saved('linear/linear-key')).toBe(true);
    await linear.click();
    await question.getByRole('button', { name: 'Disconnect' }).click();
    await expect(page.getByRole('button', { name: 'Connect Linear', exact: true })).toBeVisible();
    expect(saved('linear/linear-key')).toBe(false);
    // the code hosts: one host keeps one row; a kind with many keeps its Connect row beside the account
    await expect(page.getByRole('button', { name: 'Connect Gitea', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect Bitbucket', exact: true })).toHaveCount(0);
    for (const [name, label, file] of [
      ['Bitbucket', 'Bitbucket', 'code-hosts/bitbucket.org.token'],
      ['Gitea', 'Gitea (codeberg.org)', 'code-hosts/codeberg.org.token'],
    ]) {
      await page.getByRole('button', { name: `Disconnect ${label}` }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
      await expect(page.getByRole('button', { name: `Disconnect ${label}` })).toHaveCount(0);
      await expect(page.getByRole('button', { name: `Connect ${name}`, exact: true })).toBeVisible();
      expect(saved(file)).toBe(false);
    }

    const jira = await startJira(ROOT);
    const dialog = page.locator('.dialog', { hasText: 'Connect Jira' });
    const open = page.getByRole('button', { name: 'Connect Jira', exact: true });
    const fill = async () => {
      await open.click();
      await expect(dialog.getByLabel('Site')).toHaveValue('');
      await dialog.getByLabel('Site').fill(`https://${jira.host}`);
      await dialog.getByLabel('Token').fill('pat-e2e');
    };
    await fill();
    await dialog.getByRole('link', { name: 'Create a token' }).click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1)).toContain(`${jira.host}/secure/ViewProfile.jspa`);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await fill();
    await page.mouse.click(5, 5);
    await expect(dialog).toHaveCount(0);
    expect(jira.asked).toEqual([]);
    await fill();
    await dialog.getByLabel('Token').press('Enter');
    // while it waits: pressed again, closed, nothing happens
    await expect(dialog.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await dialog.getByLabel('Token').press('Enter');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await toast('Connected to Jira as Ada');
    await expect(page.locator('.settings-row', { hasText: `Ada · ${jira.host}` })).toBeVisible();
    expect(jira.asked).toEqual(['/rest/api/2/myself Bearer pat-e2e']);
    expect(saved('jira/jira-connection')).toBe(true);
    await page.getByRole('button', { name: 'Disconnect Jira' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    await expect(open).toBeVisible();
    expect(saved('jira/jira-connection')).toBe(false);
    jira.server.close();

    await mcpControls(page, harness, { flaky, flag });
  });
});
