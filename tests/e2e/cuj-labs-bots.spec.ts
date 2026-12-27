// Bots as a Labs feature, from the shipped defaults (no flag on), with the fake agents: Settings > Labs lists Bots alone; turn it on, the first message, an item opened and closed, a bot's settings changed (saved at once), its agent changed and the Home Chat following at its next message, a bot deleted with its chats in Archived chats, Bots off while one works (with its warning), the off state, on again with everything back, and a restart. Once at 1024x682 with a 30-character bot name and a three-line item title.
import { test, expect } from './fixtures/app';
import type { Page } from '@playwright/test';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { send } from './fixtures/mm3Journey';

/** Settings > Labs through the sidebar's Settings entry. */
async function openLabs(page: Page) {
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'labs');
}

const botsRow = (p: Page) => p.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true });
const tab = (p: Page, name: string) => p.getByRole('button', { name, exact: true });

// `{}` is no override at all: the flags are as the build ships them, Bots off
test.describe('Bots from Labs, both agents', () => {
  test.use({ harnesses: 'both', env: { MOPILOT_FLAGS: '{}' }, seed: { uiState: SYSTEM_THEME } });

  test('Labs lists Bots alone, and a bot is used end to end', async ({ harness, page }) => {
    // a long journey: an agent change, a restart, Bots off and on, a delete
    test.setTimeout(240_000);
    await expect(botsRow(page)).toHaveCount(0);

    // Labs lists Bots alone: requests from GitHub, Linear and Slack wait for a real trial
    await openLabs(page);
    await expect(page.getByText('These features can change, or have rough edges.')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Bots' })).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('switch')).toHaveCount(1);
    await shootBoth(page, harness.app, 'labs-off');
    await page.getByRole('switch', { name: 'Bots' }).click();
    await expect(page.getByRole('switch', { name: 'Bots' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch')).toHaveCount(1);
    await expect(page.getByText('Restart to apply')).toHaveCount(0);
    await shootBoth(page, harness.app, 'labs-on');
    await page.getByRole('button', { name: /Back to app/ }).click();
    await botsRow(page).click();

    // the first bot's greeting shows its permission as the composer's own control, before anything is sent
    const bots = page.locator('.page-nav-column .sidebar-section[aria-label="Bots"]');
    await expect(bots.getByRole('button').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change permissions' })).toBeVisible();
    await shootBoth(page, harness.app, 'bots-greeting');
    await page.getByLabel(/^Message /).fill('Say hello');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Say hello').first()).toBeVisible();

    // an item: closed rows, opened to its details, then closed out; the counts say nothing about zero
    await tab(page, 'Items').click();
    await expect(page.getByText(/\b0 open\b|\b0 need you\b/)).toHaveCount(0);
    await page.getByRole('button', { name: 'New item' }).click();
    await page.getByLabel('What is the work?').fill('Write the release notes');
    await page.getByLabel('Done means').fill('Notes are in CHANGELOG.md');
    await page.getByRole('button', { name: 'Open item' }).click();
    const row = page.getByRole('button', { name: /Write the release notes/ });
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Notes are in CHANGELOG.md')).toHaveCount(0);
    await shootBoth(page, harness.app, 'bots-item-closed');
    await row.click();
    await expect(page.getByText('Done means: Notes are in CHANGELOG.md')).toBeVisible();
    await page.getByLabel('Comment on this item').fill('Start with the Labs page');
    await page.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(page.getByText('Start with the Labs page')).toBeVisible();
    await shootBoth(page, harness.app, 'bots-item-open');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByText('1 open')).toHaveCount(0);

    // settings: MoPilot's own rows, saved at once, no Save button
    await tab(page, 'Settings').click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await shootBoth(page, harness.app, 'bots-settings');
    const name = page.locator('input[aria-label="Name"]');
    await name.fill('Scout');
    await name.press('Enter');
    await expect(bots.getByRole('button', { name: /Scout/ })).toBeVisible();
    const purpose = page.getByRole('textbox', { name: 'Purpose', exact: true });
    await purpose.fill('Watches the release branch');
    await purpose.blur();
    await expect(page.getByText('Watches the release branch').first()).toBeVisible();
    await page.getByRole('button', { name: 'Change permissions' }).click();
    await page.getByRole('menuitemradio', { name: /Read-only/ }).click();
    await expect(page.getByRole('button', { name: 'Change permissions' })).toContainText('Read-only');
    // an empty name is refused: the old one comes back
    await name.fill('');
    await name.blur();
    await expect(name).toHaveValue('Scout');

    // the agent: its Home Chat follows at its next message (the app's own switch), and the bot still knows itself
    const agent = page.getByRole('button', { name: 'Agent', exact: true });
    const before = (await agent.innerText()).trim();
    const other = before.includes('Codex') ? 'Claude Code' : 'Codex';
    await agent.click();
    await page.getByRole('menuitemcheckbox', { name: other }).click();
    await expect(agent).toContainText(other);
    await expect(page.getByText('Its Home Chat moves at its next message.')).toBeVisible();
    await shootBoth(page, harness.app, 'bots-agent-changed');
    await tab(page, 'Chat').click();
    const home = (await page.locator('.thread-view').getAttribute('data-thread-id'))!;
    await send(page, 'Who are you, and what is on your list?');
    // the new agent answers in the same chat: its record goes on there, and nothing of the switch is left waiting
    const chat = () =>
      page.evaluate(async (id) => {
        const { turn, pendingSwitch, switching, queue } = (await window.native.session.snapshot(id)) as any;
        const record = (await window.native.chats.snapshot()).chats[id];
        return {
          on: record?.segments?.at(-1)?.harness ?? null,
          turn,
          waiting: pendingSwitch?.harness ?? null,
          switching: switching?.harness ?? null,
          queued: queue.length,
        };
      }, home);
    await expect
      .poll(chat, { timeout: 60_000 })
      .toEqual({ on: other === 'Codex' ? 'codex' : 'claude', turn: 'idle', waiting: null, switching: null, queued: 0 });
    await shootBoth(page, harness.app, 'bots-after-agent-change');
    await tab(page, 'Settings').click();
    await expect(page.getByText('Its Home Chat moves at its next message.')).toHaveCount(0);

    // a restart keeps the choice and everything the bot kept
    await harness.relaunch();
    const again = harness.page;
    await botsRow(again).click();
    await tab(again, 'Settings').click();
    await expect(again.locator('input[aria-label="Name"]')).toHaveValue('Scout');
    await tab(again, 'Items').click();
    // closed by hand earlier, so it waits under its fold
    await again.getByText('Closed (1)').click();
    await expect(again.getByText('Write the release notes').first()).toBeVisible();

    // off while a bot works: the warning first, then gone from the sidebar with everything kept
    // an item in progress is what a bot's work is; SLOW makes the fake agent's turn on it last until it is stopped
    await again.getByRole('button', { name: 'New item' }).click();
    await again.getByLabel('What is the work?').fill('Count slowly to twenty SLOW');
    await again.getByRole('button', { name: 'Open item' }).click();
    await expect(again.getByRole('button', { name: /Count slowly to twenty/ })).toBeVisible();
    await openLabs(again);
    await again.getByRole('switch', { name: 'Bots' }).click();
    const turnOff = again.getByRole('button', { name: 'Turn off', exact: true });
    // a bot is working, so Bots do not go off without the warning
    await expect(turnOff).toBeVisible();
    await expect(again.getByText(/Waits stop; running chats stay as chats\./)).toBeVisible();
    await shootBoth(again, harness.app, 'labs-turn-off-warning');
    // Keep on leaves Bots on and takes the warning away; the switch asks again
    await again.getByRole('button', { name: 'Keep on', exact: true }).click();
    await expect(turnOff).toHaveCount(0);
    await expect(again.getByRole('switch', { name: 'Bots' })).toHaveAttribute('aria-checked', 'true');
    await again.getByRole('switch', { name: 'Bots' }).click();
    await turnOff.click();
    await expect(again.getByRole('switch', { name: 'Bots' })).toHaveAttribute('aria-checked', 'false');
    await again.getByRole('button', { name: /Back to app/ }).click();
    await expect(botsRow(again)).toHaveCount(0);
    // the Bots page Labs was opened from is gone: the new chat page shows, not an empty one
    await expect(again.locator('.home-composer')).toBeVisible();
    await shootBoth(again, harness.app, 'bots-off');

    // on again: the bot, its item and its chat are back
    await openLabs(again);
    await again.getByRole('switch', { name: 'Bots' }).click();
    await again.getByRole('button', { name: /Back to app/ }).click();
    await botsRow(again).click();
    await expect(again.getByRole('button', { name: 'Back to chats' })).toBeVisible();
    await tab(again, 'Items').click();
    await again.getByText('Closed (1)').click();
    await expect(again.getByText('Write the release notes').first()).toBeVisible();

    // delete: its chats are not lost, they wait in Archived chats as ordinary chats; its folder stays
    await tab(again, 'Settings').click();
    await expect(again.getByText('Its chats go to Archived chats. Its folder stays.')).toBeVisible();
    await again.getByRole('button', { name: 'Delete…' }).click();
    await shootBoth(again, harness.app, 'bots-delete-confirm');
    await again.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(again.getByText('Meet your first bot').or(again.getByText('New bot')).first()).toBeVisible();
    await again
      .getByRole('button', { name: /Back to app|Back to chats/ })
      .first()
      .click();
    await openLabs(again);
    await openSettingsSection(again, 'archived');
    // the Home Chat is in Archived chats under the title the agent gave it
    await expect(again.getByText('Fake chat title').first()).toBeVisible();
    await shootBoth(again, harness.app, 'bots-archived-chats');
    // restorable as an ordinary chat: it leaves Archived chats and is in the sidebar
    await again.getByRole('button', { name: 'Unarchive' }).first().click();
    await expect(again.getByText('Fake chat title')).toHaveCount(0);
    await again.getByRole('button', { name: /Back to app/ }).click();
    await expect(again.getByRole('complementary').getByText('Fake chat title').first()).toBeVisible();
  });
});

test.describe('Bots at 1024x682 with long names', () => {
  test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1' }, seed: { uiState: SYSTEM_THEME } });

  test('a 30-character bot name and a three-line item title stay inside their rows', async ({ harness, page }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await botsRow(page).click();
    await tab(page, 'Settings').click();
    const name = page.locator('input[aria-label="Name"]');
    await name.fill('Release branch watcher number 7');
    await name.press('Enter');
    await expect(page.getByRole('heading', { name: 'Release branch watcher number 7', level: 1 })).toBeVisible();
    // its row in the nav ends in an ellipsis inside the row: no faded half letter, nothing pushed out (the row is narrowed so any name is cut)
    const label = page.locator('.side-row-label', { hasText: 'Release branch' }).first();
    const row = await label.evaluate((el) => {
      const rowEl = el.closest('.side-row') as HTMLElement;
      rowEl.style.width = '150px';
      const css = getComputedStyle(el);
      const out = {
        cut: el.scrollWidth > el.clientWidth,
        overflow: css.textOverflow,
        mask: css.webkitMaskImage,
        inside: el.getBoundingClientRect().right <= rowEl.getBoundingClientRect().right,
      };
      rowEl.style.width = '';
      return out;
    });
    expect(row).toEqual({ cut: true, overflow: 'ellipsis', mask: 'none', inside: true });
    await shootBoth(page, harness.app, 'bots-long-name-settings');
    await tab(page, 'Items').click();
    await page.getByRole('button', { name: 'New item' }).click();
    const title = 'Write the release notes for every change since the last stable build, check each link and ask the team';
    await page.getByLabel('What is the work?').fill(title);
    await page.getByRole('button', { name: 'Open item' }).click();
    await page.getByRole('button', { name: new RegExp(title.slice(0, 30)) }).click();
    // the tabs always show whole: purpose gives way first, then the name shortens
    for (const label of ['Chat', 'Items', 'Chats']) {
      const box = await tab(page, label).boundingBox();
      expect(box, `${label} is on screen`).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(1024);
    }
    // nothing spills out of the page sideways
    const spill = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(spill).toBe(false);
    await shootBoth(page, harness.app, 'bots-long-item');
    await tab(page, 'Chat').click();
    await shootBoth(page, harness.app, 'bots-long-name-chat');
  });
});
