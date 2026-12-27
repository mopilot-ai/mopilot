// What a chat may do when it changes agents with nobody to tap (#6336): a Full access chat whose agent reaches its usage limit goes on with Approve for me, the
// divider says so and its action raises the chat again; with "Keep Full access when switching by itself" on it keeps Full access; a Plan chat in Global Auto
// whose target has no plan mode sends its message on the agent it is on, while an Ask chat moves. Fake Claude Code, Codex, opencode and Cursor, no VM.
// e2e-covers: electron/session/switchPermission.cjs electron/session/switchStarted.cjs electron/autoRoute/service.cjs src/session/raiseAccess.ts
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { settingsEntry } from './fixtures/settings';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const permButton = (page: Page) => page.getByRole('button', { name: 'Change permissions' });
const divider = (page: Page) => page.locator('.switch-divider');

/** The divider's layout: the icon keeps its size, a rule stands at both sides of the first line, what was lowered is centred under it, and each action is whole. */
async function expectDividerLayout(page: Page) {
  // every box in one look, and looked at again until it holds: the summary beside the chat (308px) gives way a moment
  // after the window got narrower, and boxes read one after another came from before and after
  await expect(async () => {
    const { row, head, icon, lowered, actions } = await divider(page).evaluate((el) => {
      const box = (part: Element) => {
        const { x, y, width, height } = part.getBoundingClientRect();
        return { x, y, width, height };
      };
      const at = (selector: string) => box(el.querySelector(selector)!);
      return {
        row: at('.switch-divider-row'),
        head: at('.switch-divider-head'),
        icon: at('.switch-divider-head svg'),
        lowered: at('.switch-divider-lowered'),
        actions: Array.from(el.querySelectorAll('button'), box),
      };
    });
    expect(Math.round(icon.width)).toBe(13);
    // 16px of rule and the 8px gap, at both sides
    expect(head.x - row.x).toBeGreaterThanOrEqual(23.5);
    expect(row.x + row.width - (head.x + head.width)).toBeGreaterThanOrEqual(23.5);
    expect(lowered.y).toBeGreaterThanOrEqual(head.y + head.height);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(action.height).toBeLessThan(2 * icon.height);
  }).toPass({ timeout: 10_000 });
}

const limited = (d: Dirs) => fs.writeFileSync(path.join(d.claudeHome, '.fake-limited'), '');
const limit = (prefs: Record<string, unknown>) => ({
  uiState: { ...SYSTEM_THEME, prefs: { ...SYSTEM_THEME.prefs, autoSwitchHarnessOnLimit: true, ...prefs } },
  files: limited,
});

/** A chat on Claude Code in Full access whose first message meets the usage limit. */
async function fullAccessChatAtItsLimit(page: Page) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Opus' }).click();
  await page.keyboard.press('Escape');
  await permButton(page).click();
  await page.locator('.perm-menu .perm-item.full-access').click();
  await composer(page).fill('Keep working with full access');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript(page)).toContainText('Claude AI usage limit reached');
  await expect(transcript(page).getByText(/fake-codex:.*\bContinue$/s)).toBeVisible({ timeout: 20_000 });
}

test.describe('a usage-limit switch of a Full access chat', () => {
  test.use({ harnesses: 'both', seed: limit({}) });

  test('goes on with Approve for me, says so on the divider, and the divider raises the chat', async ({ page, harness }) => {
    await fullAccessChatAtItsLimit(page);
    await expect(divider(page)).toContainText('Full access lowered to Approve for me');
    await expect(permButton(page)).not.toContainText('Full access');
    await expectDividerLayout(page);
    await shootBoth(page, harness.app, 'switch-divider-lowered');
    // the longest the words get: a narrow window
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 1024, height: 682 });
    await expect(divider(page)).toContainText('Full access lowered');
    await expectDividerLayout(page);
    await shootBoth(page, harness.app, 'switch-divider-narrow');
    await page.setViewportSize({ width: 720, height: 682 });
    await expect(divider(page)).toContainText('Full access lowered');
    await expectDividerLayout(page);
    await shootBoth(page, harness.app, 'switch-divider-720');
    if (wide) await page.setViewportSize(wide);
    await page.getByRole('button', { name: 'Allow Full access', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Allow Full access', exact: true })).toHaveCount(0);
    await expect(permButton(page)).toContainText('Full access');
    // the divider keeps its words: the user still finds what was lowered when they come back
    await expect(divider(page)).toContainText('Full access lowered');
    await shootBoth(page, harness.app, 'switch-divider-raised');
  });
});

test.describe('with Keep Full access when switching by itself on', () => {
  test.use({ harnesses: 'both', seed: limit({ keepFullAccessOnAutoSwitch: true }) });

  test('the usage-limit switch keeps Full access and has nothing to say about it', async ({ page }) => {
    await fullAccessChatAtItsLimit(page);
    await expect(divider(page)).not.toContainText('Full access lowered');
    await expect(page.getByRole('button', { name: 'Allow Full access', exact: true })).toHaveCount(0);
    await expect(permButton(page)).toContainText('Full access');
  });
});

test.describe('the setting', () => {
  test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

  test('is in Settings, General, off, beside the rows about automatic switching', async ({ page, harness }) => {
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await page.locator('.side-row', { hasText: 'General' }).first().click();
    const row = page.locator('.settings-row', { has: page.getByText('Keep Full access when switching by itself', { exact: true }) });
    await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    // among the rows about automatic switching: its neighbours are in the shot
    await row.scrollIntoViewIfNeeded();
    await expect(page.getByText('Switch harness at a usage limit', { exact: true })).toBeVisible();
    await shootBoth(page, harness.app, 'settings-keep-full-access');
    await row.getByRole('switch').click();
    await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });
});

const select = (id: string, currentValue: string, values: string[]) => ({
  id,
  name: id,
  category: id,
  type: 'select',
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});

/**
 * A Global Auto chat on a Claude Code login that is out of usage: the router picks the one other agent, whose billing the setting allows. The fake Claude
 * still answers, so what the message does tells where it went. opencode has an Ask row, so an Ask chat goes there on it; Cursor's own modes are no row
 * of the ladder (no Plan, nothing as safe as Ask), so a chat of either kind has nowhere as safe on it and stays.
 */
const routed = (permission: 'default' | 'plan', agent: 'opencode' | 'cursor') => {
  const session = '5d2f8a41-7c3e-4b9a-9e1d-2a6b4c8d0e3f';
  const chat = `claude:${session}`;
  return {
    harnesses: 'claude' as const,
    acp:
      agent === 'cursor'
        ? { cursor: { modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'agent' }] } } }
        : { opencode: { configOptions: [select('mode', 'mopilot-ask', ['build', 'plan', 'mopilot-ask', 'mopilot-full'])] } },
    seed: {
      uiState: { ...SYSTEM_THEME, prefs: { ...SYSTEM_THEME.prefs, autoSwitchBilling: 'subscriptionThenPaid' } },
      claudeSessions: [{ id: session, cwd: 'work', title: 'In Global Auto', turns: ['an earlier request'] }],
      threads: {
        [`${encodeURIComponent(chat)}.v2`]: {
          schemaVersion: 2,
          id: chat,
          segments: [{ kind: 'claude', nativeId: session, start: 0, count: null }],
          meta: { config: { autoRoute: 'global', permission, autoRouteState: { turns: 0, switchedAt: null } } },
          updatedAt: Date.now(),
        },
      },
      files: (d: Dirs) =>
        fs.writeFileSync(
          path.join(d.userData, 'claude-login-marks.json'),
          JSON.stringify({ default: { limitedUntil: Date.now() + 3_600_000 } }),
        ),
    },
  };
};

/** The messages the fake agent was asked to answer. */
const toAgent = (harness: Harness, agent: string) =>
  harness
    .acpLog(agent)
    .filter((l) => l.kind === 'in' && l.msg.method === 'session/prompt')
    .map((l) => JSON.stringify(l.msg.params));

const openRouted = async (page: Page) => {
  await page.getByRole('complementary').getByText('In Global Auto', { exact: true }).first().click();
  await expect(transcript(page).getByText('fake-claude: an earlier request', { exact: true })).toBeVisible();
};

test.describe('an Ask chat in Global Auto', () => {
  test.use(routed('default', 'opencode'));

  test('moves to the agent the router picks, in that agent’s Ask mode', async ({ page, harness }) => {
    await openRouted(page);
    await composer(page).fill('first question');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(divider(page)).toContainText('opencode', { timeout: 30_000 });
    await expect.poll(() => toAgent(harness, 'opencode').filter((p) => p.includes('first question')).length, { timeout: 30_000 }).toBe(1);
    await shootBoth(page, harness.app, 'global-auto-ask-moved');
  });
});

test.describe('a Plan chat in Global Auto', () => {
  test.use(routed('plan', 'cursor'));

  test('stays where it is, as that agent has no plan mode, and its messages go out there', async ({ page, harness }) => {
    await openRouted(page);
    for (const text of ['first plan question', 'second plan question']) {
      await composer(page).fill(text);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(transcript(page).getByText(`fake-claude: ${text}`, { exact: true })).toBeVisible({ timeout: 30_000 });
    }
    expect(toAgent(harness, 'cursor').filter((p) => p.includes('plan question'))).toEqual([]);
    await expect(page.locator('.switch-chip')).toHaveCount(0);
    await expect(divider(page)).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Queued messages' })).toHaveCount(0);
    await expect(permButton(page)).toContainText('Plan');
    await shootBoth(page, harness.app, 'global-auto-plan-stays');
  });
});
