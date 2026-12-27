// Bug bash of Settings (2026-12-26): every button the other specs don't reach, each pressed and its own result read.
// The shortcut rows run in a loop; a fake computer-use helper, a self-pairing, a recording made here and the update
// hook stand in for what a runner lacks. Against both fakes.
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry, settingsLabel } from './fixtures/settings';
import { captureExternal } from './fixtures/externalUrls';

// Chrome is stood in for by a script that notes what it was asked to open: a real one would outlive the app
const CHROME_LOG = path.join(os.tmpdir(), `mopilot-sweep-chrome-${process.pid}`);
const CHROME = `${CHROME_LOG}.sh`;
test.beforeAll(() => fs.writeFileSync(CHROME, `#!/bin/sh\necho "$@" >> '${CHROME_LOG}'\n`, { mode: 0o755 }));
test.use({ harnesses: 'both', env: { MOPILOT_CHROME_RELAY_EXECUTABLE: CHROME } });

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

async function openPage(page: Page, id: string) {
  await page.locator('.settings-nav .side-row', { has: page.getByText(settingsLabel(id), { exact: true }) }).click();
  await expect(page.locator('.settings-title')).toHaveText(settingsLabel(id));
  // the rows that wait for main
  await page.waitForTimeout(700);
}

/** Leaves the page and comes back, so what shows is what was stored. */
async function reopen(page: Page, id: string) {
  await openPage(page, 'labs');
  await openPage(page, id);
}

const row = (page: Page, title: string) =>
  page
    .locator('.settings-page .settings-row')
    .filter({ has: page.locator('.settings-row-title').getByText(title, { exact: true }) })
    .first();

/** Runs each press, keeps going past a failed one, and fails at the end with every one that did nothing. */
function presses() {
  const dead: string[] = [];
  return {
    dead,
    press: async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
        console.log(`PRESS\t${what}\tworks`);
      } catch (e) {
        dead.push(`${what}: ${String(e).split('\n').slice(0, 3).join(' ').slice(0, 260)}`);
        console.log(`PRESS\t${what}\tdead`);
      }
    },
  };
}

test('every shortcut row records its own keys, keeps them, removes them and restores its default', async ({ page }) => {
  test.setTimeout(600_000);
  await openSettings(page);
  await openPage(page, 'shortcuts');
  const rows = page.locator('.settings-page .settings-row');
  const titles = await page.locator('.settings-page .settings-row-title').allTextContents();
  expect(titles.length).toBeGreaterThan(80);
  /** Each row's keys, as drawn. */
  const shown = () => rows.evaluateAll((all) => all.map((r) => r.querySelector('kbd, .settings-value')?.textContent ?? ''));
  const defaults = await shown();
  const chords: string[] = [];
  for (const mods of ['Control+Alt+Shift', 'Control+Alt', 'Alt+Shift']) {
    for (const k of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') chords.push(`${mods}+${k}`);
    for (let f = 1; f <= 12; f++) chords.push(`${mods}+F${f}`);
  }
  const set: string[] = [];
  let next = 0;
  for (let i = 0; i < titles.length; i++) {
    const at = rows.nth(i);
    // a chord another action already holds is refused: the next one is tried
    for (;;) {
      await at.getByRole('button', { name: 'Edit shortcut' }).click();
      await expect(at.locator('.kbd-recording')).toBeVisible();
      await page.keyboard.press(chords[next++]);
      const taken = page.locator('.settings-page [role="alert"]');
      await expect(at.locator('.kbd-recording').or(taken).first())
        .toBeVisible({ timeout: 100 })
        .catch(() => {});
      if (await taken.count()) {
        await page.keyboard.press('Escape');
        continue;
      }
      break;
    }
    await expect(at.locator('.kbd-recording'), titles[i]).toHaveCount(0);
    await expect(at.getByRole('button', { name: 'Restore default' }), titles[i]).toBeVisible();
    set.push((await at.locator('kbd').textContent()) ?? '');
  }
  // every row got keys of its own, and still has them when the page is opened again: none wrote another's setting
  expect(new Set(set).size).toBe(titles.length);
  await reopen(page, 'shortcuts');
  expect(await shown()).toEqual(set);
  console.log(`PRESS\tshortcuts Edit (${titles.length} rows)\tworks`);
  for (let i = 0; i < titles.length; i++) {
    await rows.nth(i).getByRole('button', { name: 'Remove shortcut' }).click();
    await expect(rows.nth(i).locator('.settings-value'), titles[i]).toHaveText('Unassigned');
  }
  await reopen(page, 'shortcuts');
  expect(await shown()).toEqual(titles.map(() => 'Unassigned'));
  console.log(`PRESS\tshortcuts Remove (${titles.length} rows)\tworks`);
  for (let i = 0; i < titles.length; i++) {
    await rows.nth(i).getByRole('button', { name: 'Restore default' }).click();
    await expect(rows.nth(i).getByRole('button', { name: 'Restore default' }), titles[i]).toHaveCount(0);
  }
  await reopen(page, 'shortcuts');
  expect(await shown()).toEqual(defaults);
  console.log(`PRESS\tshortcuts Restore default (${titles.length} rows)\tworks`);
});

test('the rest: quick chat, open-in, worktree root, words, recordings, computer access and the harness rows', async ({ page, harness }) => {
  test.setTimeout(420_000);
  const opened = await captureExternal(harness);
  await openSettings(page);
  page.on('dialog', (d) => void d.accept());
  const { dead, press } = presses();
  const noError = () => expect(page.locator('.toast.error, .toast[data-kind="error"]')).toHaveCount(0);

  await openPage(page, 'mini');
  await press('mini Quick Chat shortcut switch', async () => {
    const sw = page.locator('.settings-page [role="switch"]');
    const was = await sw.getAttribute('aria-checked');
    for (const want of [was === 'true' ? 'false' : 'true', was!]) {
      await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', want);
      await reopen(page, 'mini');
      await expect(sw).toHaveAttribute('aria-checked', want);
    }
  });

  await openPage(page, 'general');
  await press('general Open files in', async () => {
    const select = row(page, 'Open files in').locator('[class~="select-btn"]');
    await select.click();
    const items = page.locator('.menu .menu-item');
    const names = await items.allTextContents();
    console.log(`OPEN-IN\t${names.join(' | ')}`);
    await page.keyboard.press('Escape');
    for (const name of [...names].reverse()) {
      await select.click();
      await items.filter({ hasText: name }).first().click();
      await reopen(page, 'general');
      await expect(select).toContainText(name);
    }
  });

  await openPage(page, 'git');
  await press('git Worktree root', async () => {
    const root = row(page, 'Worktree root').locator('input');
    await root.fill(path.join(harness.dir, 'trees'));
    await root.press('Enter');
    await reopen(page, 'git');
    await expect(root).toHaveValue(path.join(harness.dir, 'trees'));
    await root.fill('');
    await root.press('Enter');
    await reopen(page, 'git');
    await expect(root).toHaveValue('');
  });
  await press('git General tab', async () => {
    await page.getByRole('button', { name: 'Environments' }).click();
    await page.getByRole('button', { name: 'General', exact: true }).last().click();
    await expect(row(page, 'Worktree root')).toBeVisible();
  });

  await openPage(page, 'voice');
  await press('voice Microphone', async () => {
    const select = row(page, 'Microphone').locator('[class~="select-btn"]');
    await select.click();
    await page.locator('.menu .menu-item').filter({ hasText: 'System default' }).click();
    await reopen(page, 'voice');
    await expect(select).toContainText('System default');
  });
  await press('voice Project for new words', async () => {
    const select = row(page, 'Add words').locator('[class~="select-btn"]');
    await select.click();
    const items = page.locator('.menu .menu-item');
    const names = await items.allTextContents();
    await items
      .filter({ hasText: names.at(-1)! })
      .last()
      .click();
    await expect(select).toContainText(names.at(-1)!);
  });
  await press('voice recordings: open, Play, Delete all', async () => {
    // a clip made here, saved where Dictate saves them
    const bytes = await page.evaluate(async () => {
      const ac = new AudioContext();
      const out = ac.createMediaStreamDestination();
      const tone = ac.createOscillator();
      tone.connect(out);
      tone.start();
      const rec = new MediaRecorder(out.stream, { mimeType: 'audio/webm' });
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      const done = new Promise((r) => (rec.onstop = r));
      rec.start();
      await new Promise((r) => setTimeout(r, 600));
      rec.stop();
      await done;
      await ac.close();
      return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
    });
    const dir = path.join(harness.dir, 'userData', 'recordings');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '1.webm'), Buffer.from(bytes));
    fs.writeFileSync(path.join(dir, '1.json'), JSON.stringify({ text: 'a clip made by the sweep', at: Date.now() }));
    await reopen(page, 'voice');
    await row(page, 'Recent recordings').click();
    const clip = page.locator('.settings-page .settings-row', { hasText: 'a clip made by the sweep' });
    await expect(clip).toBeVisible();
    await page.evaluate(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const playing = play.call(this);
        void playing.then(() => ((window as any).__played = this.src.slice(0, 11)));
        return playing;
      };
    });
    await clip.getByRole('button', { name: 'Play' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__played ?? '')).not.toBe('');
    await noError();
    await row(page, 'Delete all recordings').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('No recordings yet')).toBeVisible();
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });

  await openPage(page, 'about');
  await press('about Chat data', async () => {
    await page.getByRole('button', { name: 'Chat data' }).click();
    await expect(page.getByTestId('migration-report')).toBeVisible();
  });

  await openPage(page, 'computer-access');
  const lan = row(page, 'Allow computers on this network').getByRole('switch');
  const enabled = row(page, 'Let paired devices use this Mac').getByRole('switch');
  await press('computer-access Let paired devices', async () => {
    await enabled.click();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await reopen(page, 'computer-access');
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
  });
  await press('computer-access Allow computers on this network', async () => {
    await lan.click();
    await expect(lan).toHaveAttribute('aria-checked', 'true');
    await reopen(page, 'computer-access');
    await expect(lan).toHaveAttribute('aria-checked', 'true');
    await lan.click();
    await expect(lan).toHaveAttribute('aria-checked', 'false');
  });
  const offer = page.getByTestId('access-offer');
  const startPairing = () => row(page, 'Pair a device').getByRole('button', { name: 'Pair a device' }).click();
  const code = page.getByRole('textbox', { name: 'Pairing code from the other computer' });
  await press('computer-access Pair a device, Copy, Cancel', async () => {
    await startPairing();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    expect(await harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe((await offer.textContent()) ?? '');
    await row(page, 'Pair a device').getByRole('button', { name: 'Cancel' }).click();
    await expect(offer).toHaveCount(0);
  });
  // this app pairs with itself: it offers a code and pastes it into Other computers
  const request = page.getByTestId('access-request');
  const connect = async () => {
    await startPairing();
    await code.fill((await offer.textContent()) ?? '');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(request).toBeVisible();
    await expect(request.locator('.access-request-code')).toHaveText(
      (await page.getByTestId('access-pairing-code').locator('.access-request-code').textContent()) ?? 'no code',
    );
  };
  await press('computer-access Connect, Deny', async () => {
    await connect();
    await request.getByRole('button', { name: 'Deny' }).click();
    await expect(request).toHaveCount(0);
    await expect(page.getByTestId('access-device')).toHaveCount(0);
  });
  await press('computer-access scopes and Allow', async () => {
    await reopen(page, 'computer-access');
    await connect();
    for (const box of await request.getByRole('checkbox').all()) {
      const was = await box.isChecked();
      await box.click();
      await expect(box).toBeChecked({ checked: !was });
      await box.click();
    }
    await request.getByRole('button', { name: 'Allow' }).click();
    await expect(page.getByTestId('access-device')).toHaveCount(1);
  });
  await press('computer-access device scopes and who approves', async () => {
    const boxes = page.getByTestId('access-device').getByRole('checkbox');
    const count = await boxes.count();
    for (let i = 0; i < count; i++) {
      const was = await boxes.nth(i).isChecked();
      await boxes.nth(i).click();
      await reopen(page, 'computer-access');
      await expect(boxes.nth(i)).toBeChecked({ checked: !was });
    }
  });
  await press('computer-access Remove device and Forget computer', async () => {
    await page.getByTestId('access-device').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByTestId('access-device')).toHaveCount(0);
    await page.getByRole('button', { name: 'Forget' }).click();
    await expect(page.getByRole('button', { name: 'Forget' })).toHaveCount(0);
    await expect(page.getByTestId('access-log')).toContainText(/\S/);
  });
  // each harness's row on the pages that list them: the button is pressed and the page stays sound
  for (const id of ['computer', 'browser']) {
    await openPage(page, id);
    const buttons = page.locator('.settings-page .settings-row:has(.native-status) button');
    const names = await buttons.allTextContents();
    console.log(`STATUS\t${id}\t${names.join(' | ') || 'no buttons'}`);
    for (let i = 0; i < names.length; i++) {
      await press(`${id} status row ${i}: ${names[i]}`, async () => {
        const before = (await opened()).length;
        const rows = await page.locator('.settings-page .settings-row:has(.native-status)').allTextContents();
        await buttons.nth(i).click();
        await page.waitForTimeout(1500);
        if (names[i] === 'Connect') {
          const asked = fs.readFileSync(CHROME_LOG, 'utf8');
          console.log(`CHROME-OPEN\t${asked.trim()}`);
          expect(asked).toMatch(/:\/\//);
        }
        const toasts = await page.locator('.toast').allTextContents();
        console.log(`AFTER\t${id}\t${names[i]}\topened=${(await opened()).slice(before).join(',')}\ttoasts=${toasts.join(' / ')}`);
        console.log(`ROWS\t${rows.join(' | ')}`);
        await reopen(page, id);
      });
    }
  }

  await openPage(page, 'computer');
  // the health card's own button, outside the harness rows
  const health = page.locator('.settings-page button:not(.settings-row:has(.native-status) button)', { hasText: 'Try again' });
  for (let i = 0, n = await health.count(); i < n; i++) {
    await press(`computer health Try again ${i}`, async () => {
      await health.nth(i).click();
      await page.waitForTimeout(1500);
      await noError();
      await reopen(page, 'computer');
    });
  }
  console.log(`HEALTH\t${await health.count()}`);

  await openPage(page, 'browser');
  await press('browser Your Chrome rows', async () => {
    const select = row(page, 'Preferred browser').locator('[class~="select-btn"]');
    await select.click();
    await page.locator('.menu .menu-item').filter({ hasText: 'Chrome' }).last().click();
    await page.waitForTimeout(1500);
    const titles = await page.locator('.settings-page .settings-row-title').allTextContents();
    console.log(`CHROME\t${titles.join(' | ')}`);
  });

  expect(dead).toEqual([]);
});

test.describe('computer use', () => {
  test.use({ harnesses: 'claude', computerHelper: true });

  test('Computer use: every button of the permissions, background control and blocked apps', async ({ page, harness }) => {
    test.setTimeout(240_000);
    const helper = harness.helper!;
    helper.permissions.screenRecording = false;
    helper.permissions.inputMonitoring = false;
    const opened = await captureExternal(harness);
    await openSettings(page);
    await openPage(page, 'computer');
    const { dead, press } = presses();
    console.log(
      `CU\t${(await page.locator('.settings-page button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') || x.textContent))).join(' | ')}`,
    );
    for (const name of await page
      .locator('.settings-page button[aria-label^="Open System Settings for"]')
      .evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')!))) {
      await press(`computer ${name}`, async () => {
        const before = (await opened()).length;
        await page.getByRole('button', { name, exact: true }).click();
        await expect.poll(async () => (await opened()).length).toBeGreaterThan(before);
      });
    }
    for (const name of await page
      .locator('.settings-page button[aria-label^="Request "]')
      .evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')!))) {
      await press(`computer ${name}`, async () => {
        const before = helper.log.length;
        await page.getByRole('button', { name, exact: true }).click();
        await expect.poll(() => helper.log.length).toBeGreaterThan(before);
      });
    }
    const plain = page.locator('.settings-page button:not([aria-label])', { hasText: 'Open System Settings' });
    for (let i = 0, n = await plain.count(); i < n; i++) {
      await press(`computer Open System Settings ${i}`, async () => {
        const before = (await opened()).length;
        await plain.nth(i).click();
        await expect.poll(async () => (await opened()).length).toBeGreaterThan(before);
      });
    }
    const switchRows = page.locator('.settings-page .settings-row').filter({ has: page.getByRole('switch') });
    for (const title of await switchRows.locator('.settings-row-title').allTextContents()) {
      const sw = row(page, title).getByRole('switch');
      await press(`computer switch ${title}`, async () => {
        const was = await sw.getAttribute('aria-checked');
        const want = was === 'true' ? 'false' : 'true';
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', want);
        await reopen(page, 'computer');
        await expect(row(page, title!).getByRole('switch')).toHaveAttribute('aria-checked', want);
      });
    }
    await press('computer block and unblock an app', async () => {
      const box = page.getByRole('textbox', { name: 'Bundle ID to block' });
      await box.fill('com.example.bank');
      await page.getByRole('button', { name: 'Block', exact: true }).click();
      await expect(row(page, 'com.example.bank')).toBeVisible();
      await row(page, 'com.example.bank').getByRole('button').click();
      await expect(row(page, 'com.example.bank')).toHaveCount(0);
    });
    expect(dead).toEqual([]);
  });
});

test.describe('an update', () => {
  test.use({ harnesses: 'claude', mainRequire: [path.join(__dirname, 'fixtures', 'update-hook.cjs')] });

  test('About: Check for updates, What’s new, Download update and Restart to update', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await openSettings(page);
    await openPage(page, 'about');
    const { dead, press } = presses();
    const hook = <T>(run: string) =>
      harness.app.evaluate((_e, code) => new Function('u', `return (${code})`)((globalThis as any).__updateHook), run) as Promise<T>;
    const button = (name: string) => page.locator('.settings-page').getByRole('button', { name, exact: true });
    await press('about Check for updates', async () => {
      await hook('(u.updater.check = async () => { u.checked = (u.checked || 0) + 1; return u.updater.state; }, 1)');
      await button('Check for updates').click();
      await expect.poll(() => hook<number>('u.checked || 0')).toBe(1);
    });
    const ready = (manual: boolean) =>
      hook(
        `(u.updater.manual = ${manual}, u.updater.set({ status: 'ready', manual: ${manual}, available: { version: '9.9.9', notes: 'Notes of the sweep' }, error: null }), 1)`,
      );
    await press('about What’s new', async () => {
      await ready(false);
      await button('What’s new').or(button("What's new")).click();
      await expect(page.getByText('Notes of the sweep')).toBeVisible();
    });
    await press('about Download update', async () => {
      await hook('(u.installs = [], u.updater.install = async (o) => { u.installs.push(o || null); return true; }, 1)');
      await ready(true);
      await button('Download update').click();
      await expect.poll(() => hook<unknown[]>('u.installs')).toEqual([null]);
    });
    await press('about Restart to update', async () => {
      await ready(false);
      await button('Restart to update').click();
      await expect.poll(() => hook<unknown[]>('u.installs')).toEqual([null, { when: 'now' }]);
    });
    expect(dead).toEqual([]);
  });
});

test.describe('an unreadable computer access file', () => {
  test.use({
    seed: {
      files: ({ userData }) => {
        fs.mkdirSync(path.join(userData, 'computer-access'), { recursive: true });
        fs.writeFileSync(path.join(userData, 'computer-access', 'store.json'), '{ not json');
      },
    },
  });

  test('Computer access: Reset starts over', async ({ page }) => {
    await openSettings(page);
    page.on('dialog', (d) => void d.accept());
    await openPage(page, 'computer-access');
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(row(page, 'Let paired devices use this Mac').getByRole('switch')).toBeVisible();
    console.log('PRESS\tcomputer-access Reset\tworks');
  });
});
