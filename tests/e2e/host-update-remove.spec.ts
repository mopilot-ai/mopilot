// Settings › My machines, a Host that is not the app's build and Remove (#4047, #4048), and a Host that is not where the app installed it (#5840: Update says so in words, never a stack line, and Reinstall Host runs the Add install there): the row says "Update required" (these fake Hosts list no chats) with Update, a failed update names its cause and offers Try again, Rotate this Mac's key asks first and names the machines that stop it (#4142), and Remove asks first: it names a running turn, uninstalls the Host on a machine that answers (the fake ssh logs `uninstall` and the deletion of its files) and says the Host stays on one that does not. Both themes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { THEMES, shoot, themeSeed } from './fixtures/shoot';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-update-remove-e2e-')));
const harnesses = [{ id: 'claude', detected: true, signedIn: true }];
const record = (id: string, lastHeartbeat?: number, o: object = {}) => ({
  id: `ssh:${id}`,
  name: id,
  address: id,
  socketPath: '/h/host.sock',
  capabilities: { shell: true },
  harnesses,
  get lastHeartbeat() {
    return lastHeartbeat ?? Date.now();
  },
  setup: '',
  ...o,
});
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

for (const theme of THEMES) {
  test.describe(theme, () => {
    const log = path.join(ROOT, `log-${theme}`);
    const busy = path.join(ROOT, `busy-${theme}`);
    const fail = path.join(ROOT, `fail-${theme}`);
    test.use({
      harnesses: 'claude',
      shellPath: [FAKE_SSH_BIN],
      env: {
        MOPILOT_HOST_DEV: '1',
        FAKE_HOST_ROOT: ROOT,
        FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
        FAKE_HOST_BUILD: 'an-older-build',
        FAKE_HOST_LOG: log,
        FAKE_HOST_BUSY: busy,
        FAKE_HOST_UNINSTALL_FAIL: fail,
        FAKE_HOST_LOCKED: 'me@gone',
        PATH: withPath([FAKE_SSH_BIN]),
      },
      seed: {
        uiState: { prefs: { ...themeSeed(theme).prefs, autoUpdate: false, sshHosts: ['me@old', 'me@gone'] } },
        userData: {
          'host-registry.json': {
            version: 1,
            // me@old is paired (it has its Host's name): an update to an unpaired machine says "Pair again" instead (#4237)
            hosts: [
              record('me@old', undefined, { hostKey: 'ab'.repeat(16) }),
              record('me@gone', Date.now() - 2 * 3_600_000, { hostKey: 'cd'.repeat(16) }),
            ],
          },
        },
      },
    });

    test('an older Host offers Update and a failure says why; Remove asks first and uninstalls, or says the Host stays', async ({
      page,
    }) => {
      for (const f of [log, busy, fail]) fs.rmSync(f, { force: true });
      await openConnections(page);
      const mine = page.getByRole('region', { name: 'Machines' });
      const row = (name: string) => mine.locator('.machine-item', { has: page.locator('.machine-name', { hasText: name }) });
      const old = row('me@old');

      // the Host reports 0.0.1, older than this app's: Update, and a failure on a paired machine (the fake machine has no build for this app) names its cause
      await expect(old.locator('.machine-status')).toHaveText('Update required', { timeout: 45_000 });
      await shoot(page, 'update-offered');
      await old.getByRole('button', { name: 'Update the Host on me@old' }).click();
      await expect(old.locator('.machine-status')).toHaveText('Update failed', { timeout: 60_000 });
      await expect(old.getByRole('button', { name: 'Try again the Host on me@old' })).toBeVisible();
      await shoot(page, 'update-failed');

      // Rotate this Mac's key asks first, and with a machine that is out of date and one that is offline it says which ones stop it and that nothing changed
      await page.getByRole('button', { name: 'Rotate this Mac’s key' }).click();
      const ask = page.getByRole('group', { name: "Rotate this Mac's key" });
      await expect(ask).toContainText('Every machine must be online and up to date');
      await shoot(page, 'rotate-ask');
      await ask.getByRole('button', { name: 'Rotate', exact: true }).click();
      const outcome = page.getByRole('status', { name: 'Key rotation result' });
      await expect(outcome).toContainText('Every machine must be online and up to date first:', { timeout: 30_000 });
      await expect(outcome).toContainText('me@old');
      await expect(outcome).toContainText('me@gone');
      await shoot(page, 'rotate-blocked');

      // Remove asks first: a turn is running there, so the sheet says so
      fs.writeFileSync(busy, 'on');
      const open = async (name: string) => {
        const more = row(name).getByRole('button', { name: `More for ${name}` });
        await expect(async () => {
          if (await page.getByRole('menu').count()) await more.click();
          await more.click();
          await page.getByRole('menuitem', { name: 'Remove' }).click({ timeout: 2_000 });
        }).toPass({ timeout: 30_000 });
        return page.locator('.dialog', { hasText: `Remove ${name}` });
      };
      const sheet = await open('me@old');
      await expect(sheet.locator('.machine-sheet-lede')).toHaveText([
        'Stops the Host on me@old and deletes its files.',
        'A turn is running there. It will stop.',
      ]);
      await shoot(page, 'remove-sheet');

      // a Host that cannot be stopped stays in the list with its cause, and Remove here only forgets it
      fs.writeFileSync(fail, 'on');
      await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(sheet.locator('.machine-sheet-error')).toHaveText('No bin.', { timeout: 30_000 });
      await expect(old).toBeVisible();
      await shoot(page, 'remove-failed');
      fs.rmSync(fail);
      await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(old).toHaveCount(0, { timeout: 30_000 });
      const calls = fs
        .readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).method);
      expect(calls).toEqual(expect.arrayContaining(['uninstall', 'purge']));

      // a machine that does not answer is forgotten here only, and the sheet says its Host stays
      const gone = await open('me@gone');
      await expect(gone.locator('.machine-sheet-lede')).toHaveText([
        "The Host and chats' files stay on me@gone. This only removes it here.",
        'To delete those files later, add the machine again and choose Remove, or delete ~/.mopilot-host and the Host data directory there.',
      ]);
      await shoot(page, 'remove-offline');
      await gone.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(row('me@gone')).toHaveCount(0, { timeout: 30_000 });
      await expect(
        page.getByText("me@gone removed here. Its Host and chats' files remain there; add it again and Remove to delete them."),
      ).toBeVisible();
    });
  });
}

// a Host that is not where the app installed it (#5840): Update fails with the cause in words, the row says "Host missing", and its one click, Reinstall Host, runs the
// same install Add uses on that machine (the fake ssh's trail shows the install's commands reach it); Remove is not the fix
test.describe('host missing', () => {
  const trail = path.join(ROOT, 'missing-trail');
  test.use({
    harnesses: 'claude',
    shellPath: [FAKE_SSH_BIN],
    env: {
      MOPILOT_HOST_DEV: '1',
      FAKE_HOST_ROOT: ROOT,
      FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
      FAKE_HOST_BUILD: 'an-older-build',
      FAKE_HOST_MISSING: 'me@old',
      FAKE_SSH_TRAIL: trail,
      PATH: withPath([FAKE_SSH_BIN]),
    },
    seed: {
      uiState: { prefs: { autoUpdate: false, sshHosts: ['me@old'] } },
      userData: { 'host-registry.json': { version: 1, hosts: [record('me@old', undefined, { hostKey: 'ab'.repeat(16) })] } },
    },
  });

  test('the cause in words, Host missing, and Reinstall Host runs the install on that machine', async ({ page }) => {
    await openConnections(page);
    const old = page
      .getByRole('region', { name: 'Machines' })
      .locator('.machine-item', { has: page.locator('.machine-name', { hasText: 'me@old' }) });
    await expect(old.locator('.machine-status')).toHaveText('Update required', { timeout: 45_000 });
    await old.getByRole('button', { name: 'Update the Host on me@old' }).click();
    await expect(old.locator('.machine-status')).toHaveText('Host missing', { timeout: 60_000 });
    // the cause is the tooltip's sentence, never a stack line
    expect(await old.locator('.machine-sub').first().getAttribute('aria-description')).toBe(
      'MoPilot’s Host is not where this app installed it on this machine.',
    );
    await expect(old.getByRole('button', { name: 'Try again the Host on me@old' })).toHaveCount(0);
    await expect(old.getByRole('button', { name: 'Remove me@old' })).toHaveCount(0);
    const lines = () => (fs.existsSync(trail) ? fs.readFileSync(trail, 'utf8').split('\n') : []);
    const before = lines().length;
    await old.getByRole('button', { name: 'Reinstall Host on me@old' }).click();
    // the install Add uses reached the machine: its first question (the system) and the steps after it
    await expect
      .poll(
        () =>
          lines()
            .slice(Math.max(0, before - 1))
            .filter((l) => l.includes('me@old') && /uname|mopilot-host/.test(l)).length,
        {
          timeout: 60_000,
        },
      )
      .toBeGreaterThan(0);
    // the machine is still the same row (the reinstall keeps it): never removed
    await expect(old.locator('.machine-name')).toHaveText('me@old');
  });
});
