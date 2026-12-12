// One usage row for every harness: a basic harness's plan limits in the composer ring, its popover, the context card
// and the side pane, beside Codex's; windows that meter only some models never call the harness out; nothing to meter
// reads "Usage not available".
// e2e-covers: src/components/composer/ContextRing.tsx src/components/composer/ComposerPlanLimits.tsx src/components/panels/PlanUsage.tsx src/components/context/ContextPanel.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { standaloneNewChat } from './fixtures/sidebar';

const HOUR = 3_600_000;
const museUsage = JSON.stringify({
  schemaVersion: 1,
  allowance: {
    tier: 'Muse Pro',
    window: { usedPercent: 42, resetsAtMs: Date.now() + 2 * HOUR },
    weekly: { usedPercent: 18, resetsAtMs: Date.now() + 72 * HOUR },
  },
});
const reset = new Date(Date.now() + 3 * HOUR).toISOString();
// a group name no side pane has room for
const LONG_GROUP = 'Experimental research preview models with an unusually long context window';
const agyUsage = JSON.stringify({
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        { name: 'Gemini models', buckets: [{ window: '5h', remaining_fraction: 0, reset_time: reset }] },
        { name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 0.73, reset_time: reset }] },
        { name: LONG_GROUP, buckets: [{ window: 'weekly', remaining_fraction: 0.5, reset_time: reset }] },
      ],
    },
  },
});

const opencodeStats = JSON.stringify({
  tokens: { input: 900_000, output: 100_000, reasoning: 0, cache: { read: 200_000, write: 0 } },
  cost: 3.1,
});
const LOCAL = 'Last 30 days · 1.2M tokens · $3.10 reported';

test.use({
  harnesses: 'codex',
  // the fake opencode says it is 2.x (its statistics are asked only of that), and speaks ACP, not 2.x's own server
  env: { MOPILOT_FLAGS: 'harness.opencode.native=0' },
  acp: {
    muse: {
      usage: true,
      loadSession: true,
      resume: true,
      cli: { '--help': 'Usage: muse\n\nCommands:\n  usage  Show plan usage\n', 'usage --json': museUsage },
    },
    antigravity: { usage: true, cli: { '--version': '1.5.20\n', '-p /usage --output-format json --print-timeout 20s': agyUsage } },
    opencode: { usage: true, cli: { '--version': 'opencode v2.4.3\n', 'stats --days 30 --json --standalone': opencodeStats } },
  },
  // a stand-in for the token file whose presence alone lets Antigravity's usage be asked; its content is never read
  seed: {
    files: ({ home }) => {
      const dir = path.join(home, '.gemini', 'antigravity-cli');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'antigravity-oauth-token'), 'not a token');
    },
  },
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const ring = (page: Page) => page.locator('.context-ring');
const popover = (page: Page) => page.locator('.ctx-popover');

async function newChat(page: Page, harness: RegExp) {
  await standaloneNewChat(page).click();
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.getByRole('button', { name: /^Select (model|harness)$/ }).click();
  const toList = page.getByRole('button', { name: 'Select harness and model' });
  if (await toList.isVisible().catch(() => false)) await toList.click();
  await page.locator('.hp-harnesses .hp-row', { hasText: harness }).click();
}

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-acp: ${text}`, { exact: true })).toBeVisible();
}

async function shot(page: Page, info: TestInfo, name: string) {
  const file = info.outputPath(`${name}.png`);
  // a popover and the side pane slide in: the picture is of where they come to rest
  await page.waitForTimeout(600);
  await page.screenshot({ path: file, animations: 'disabled' });
  await info.attach(name, { path: file, contentType: 'image/png' });
}

test('every harness shows its plan limits the same way, and says when none are available', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 820 });

  // Muse: the plan meters the whole harness, so the ring carries it
  await newChat(page, /Muse/);
  await send(page, 'hello muse');
  await expect(ring(page)).toHaveAttribute('aria-label', /^Context: .*\. Plan usage: 5-hour limit, 42% used$/);
  await ring(page).click();
  await expect(popover(page).getByRole('region', { name: 'Usage limits' })).toContainText('Muse usage limits');
  await expect(popover(page).getByRole('meter', { name: '5-hour limit' })).toHaveAttribute('aria-valuenow', '42');
  await expect(popover(page).getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuenow', '18');
  await shot(page, info, '1-muse-ring-popover');

  // the context card draws the same limits
  await page.keyboard.press('Escape');
  const card = page.locator('.summary-context');
  if (await card.isVisible()) {
    await card.locator('summary').click();
    await expect(card.getByRole('region', { name: 'Usage limits' })).toContainText('58% left');
    await shot(page, info, '2-muse-context-card');
  }

  // the side pane lists every harness, this chat's first
  await ring(page).click();
  await popover(page).getByRole('button', { name: 'All usage' }).click();
  const limits = page.getByRole('region', { name: 'Plan limits' });
  await expect(limits.getByRole('group', { name: 'Muse plan limits' })).toContainText('This chat');
  await expect(limits.getByRole('group', { name: 'Antigravity plan limits' })).toContainText('Gemini models · 5h');
  await expect(limits.getByRole('group', { name: 'opencode plan limits' })).toContainText(
    'Usage not available · No OpenCode Go plan to meter',
  );
  await expect(limits.getByRole('group', { name: 'opencode plan limits' })).toContainText(LOCAL);
  await expect(limits.getByRole('group').first()).toHaveAttribute('aria-label', 'Muse plan limits');
  await shot(page, info, '3-side-pane-every-harness');
  // a name with no room is cut with an ellipsis, a gap off its value; the provider's own two fit whole
  const meta = (name: string) =>
    limits.locator('.acct-limit .limit-meta', { hasText: name }).evaluate((el) => {
      const [label, value] = [...el.children] as HTMLElement[];
      const [head, tail] = [...label.children] as HTMLElement[];
      return {
        cut: head.scrollWidth > head.clientWidth,
        ellipsis: getComputedStyle(head).textOverflow,
        // the window after the group is never what gets cut
        window: tail.scrollWidth <= tail.clientWidth && tail.getBoundingClientRect().right <= label.getBoundingClientRect().right + 1,
        gap: Math.round(value.getBoundingClientRect().left - label.getBoundingClientRect().right),
        inside: value.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1,
      };
    });
  const long = await meta('Experimental research preview');
  expect(long).toMatchObject({ cut: true, ellipsis: 'ellipsis', window: true, inside: true });
  expect(long.gap).toBeGreaterThanOrEqual(7);
  expect(await meta('Claude and GPT models')).toMatchObject({ cut: false, window: true, inside: true });
  // nor at a narrow window, where the pane is at its least
  await page.setViewportSize({ width: 960, height: 820 });
  await expect.poll(() => meta('Claude and GPT models')).toMatchObject({ window: true, inside: true });
  await shot(page, info, '3b-side-pane-narrow');
  await page.setViewportSize({ width: 1280, height: 820 });

  // Antigravity: one model group is out, which says nothing of the others, so the ring stays the context's
  await newChat(page, /Antigravity/);
  await send(page, 'hello antigravity');
  await expect(ring(page)).toHaveAttribute('aria-label', /^Context: [^.]*(\.\d+)?[^.]*tokens$/);
  await expect(ring(page).locator('.context-ring-alert')).toHaveCount(0);
  await ring(page).click();
  await expect(popover(page).getByRole('meter', { name: 'Gemini models · 5h' })).toHaveAttribute('aria-valuenow', '100');
  await expect(popover(page).getByRole('meter', { name: 'Claude and GPT models · 5h' })).toHaveAttribute('aria-valuenow', '27');
  await shot(page, info, '4-antigravity-popover');
  await page.keyboard.press('Escape');

  // opencode with no Go plan: quiet, with the reason, and no made-up figure
  await newChat(page, /opencode/);
  await send(page, 'hello opencode');
  await ring(page).click();
  const row = popover(page).getByRole('region', { name: 'Usage limits' });
  await expect(row).toContainText('Usage not available · No OpenCode Go plan to meter');
  await expect(row.getByRole('meter')).toHaveCount(0);
  await expect(row).toContainText(LOCAL);
  await shot(page, info, '5-opencode-not-available');
});
