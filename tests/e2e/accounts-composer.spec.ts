// The usage panel of the composer's own ring: a plan window shows its pace (a thin tick where the window's time stands, "Ahead of pace" when the use is clearly ahead), and a login on an API key shows what was spent today, as an estimate, without the panel growing once it is open. Estimated cost in Settings takes a price of the person's own for a model without one, and names the chats and projects that used the most. Real app, fake Codex and fake Claude Code.
// e2e-covers: src/components/pages/settings/EstimatedCost.tsx src/components/pages/settings/ChatCosts.tsx src/components/pages/settings/ModelPrice.tsx src/lib/modelPrices.ts src/lib/chatCosts.ts electron/ledger/chatUsage.cjs electron/app/ledgerChats.cjs src/components/composer/ContextRing.tsx src/components/composer/SpendToday.tsx src/components/composer/ComposerPlanLimits.tsx src/components/accounts/pace.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs } from './fixtures/app';
import { openAccounts, startClaudeChat } from './fixtures/accountsPage';
import { codexCliLogin } from './fixtures/codexAccounts';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const ring = (page: Page) => page.locator('button.context-ring');
const panel = (page: Page) => page.getByRole('dialog', { name: 'Usage' });

test.describe('pace in the composer panel', () => {
  test.use({
    seed: {
      files: (d: Dirs) => {
        codexCliLogin(d);
        // 70% of the 5-hour window used with 4 hours to its reset: 20% of its time has passed
        fs.writeFileSync(path.join(d.codexHome, '.fake-usage'), JSON.stringify({ used: 70, resetIn: 14400 }));
      },
      uiState: SYSTEM_THEME,
    },
  });

  test('a window clearly ahead of its pace shows the tick and the words in the composer panel', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await expect(ring(page)).toBeVisible({ timeout: 30_000 });
    await ring(page).click();
    await expect(panel(page)).toContainText('70% used');
    await expect(panel(page).getByText('Ahead of pace', { exact: true })).toBeVisible();
    await expect(panel(page).locator('.pace-tick')).toHaveAttribute('style', /left: (19|20|21)%/);
    await shootBoth(page, harness.app, 'composer-pace-ahead');
  });
});

/** Today as the ledger names its day file. */
const day = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

const KEPT = '6c1f0a52-3f5e-4a53-9a7e-2f4f2d3c1a10';

test.describe('estimated cost in Settings', () => {
  test.use({
    harnesses: 'claude',
    seed: {
      claudeSessions: [{ id: KEPT, cwd: 'ledger-app', title: 'Tidy the exporter', turns: ['export the report'] }],
      files: (d: Dirs) => {
        const line = (chat: string, req: string, tokens: number) =>
          JSON.stringify({
            v: 1,
            t: new Date().toISOString(),
            chat,
            harness: 'claude',
            pay: 'key',
            req,
            in: tokens,
            out: 0,
            outcome: 'ok',
          });
        fs.mkdirSync(path.join(d.userData, 'ledger'), { recursive: true });
        const lines = [line(`claude:${KEPT}`, 'house-model', 3_000_000), line('claude:gone', 'claude-sonnet-4-5', 1_000_000)];
        fs.writeFileSync(path.join(d.userData, 'ledger', `${day()}.jsonl`), `${lines.join('\n')}\n`);
      },
      uiState: SYSTEM_THEME,
    },
  });

  test('a model without a price is given one, changed and removed; By chat opens the chat and By project names its folder', async ({
    page,
    harness,
  }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    // the chat is in the sidebar before its usage is asked for
    await expect(page.locator(`[data-sidebar-chat="claude:${KEPT}"]`).first()).toBeVisible({ timeout: 30_000 });
    await openAccounts(page);
    const cost = page.getByTestId('estimated-cost');
    const table = (name: string) => cost.locator('table').filter({ has: page.locator('caption', { hasText: name }) });
    const house = table('By model').getByRole('row', { name: /house-model/ });
    await house.scrollIntoViewIfNeeded();
    await expect(house).toContainText('No list price');
    await shootBoth(page, harness.app, 'estimated-cost-no-price');

    await house.getByRole('button', { name: 'Set price of house-model' }).click();
    const dialog = page.getByRole('dialog', { name: 'Price of house-model' });
    await dialog.getByLabel('Input', { exact: true }).fill('two');
    await expect(dialog.getByRole('alert')).toHaveText('Enter a number from 0 to 10,000.');
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await dialog.getByLabel('Input', { exact: true }).fill('2');
    await dialog.getByLabel('Output', { exact: true }).fill('8');
    await shootBoth(page, harness.app, 'estimated-cost-price-dialog');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(house).toContainText('$6.00');
    await expect(house).toContainText('your price');
    await shootBoth(page, harness.app, 'estimated-cost-your-price');

    await house.getByRole('button', { name: 'Change price of house-model' }).click();
    await dialog.getByLabel('Input', { exact: true }).fill('3');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(house).toContainText('$9.00');
    await house.getByRole('button', { name: 'Change price of house-model' }).click();
    await dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(house).toContainText('No list price');

    await expect(table('By chat').getByRole('row', { name: /Deleted chat/ })).toContainText('$3.00');
    await expect(table('By project').getByRole('row', { name: /ledger-app/ })).toContainText('3M');
    await table('By project').scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'estimated-cost-by-chat');
    await table('By chat').getByRole('button', { name: 'Tidy the exporter' }).click();
    await expect(page.getByRole('main').getByText('export the report', { exact: true }).first()).toBeVisible();
  });
});

test.describe('spent today in the composer panel', () => {
  test.use({
    harnesses: 'claude',
    seed: {
      files: (d: Dirs) => {
        // the key bills the login: new Claude Code chats run on it
        fs.writeFileSync(path.join(d.userData, 'claude-api-key'), 'sk-ant-test-spend-today\n', { mode: 0o600 });
        fs.writeFileSync(path.join(d.userData, 'claude-auth-mode'), 'apiKey');
        // 200k tokens in and 50k out of a priced model, paid with a key, earlier today: $1.35 at list price
        const line = {
          v: 1,
          t: new Date().toISOString(),
          harness: 'claude',
          pay: 'key',
          req: 'claude-sonnet-4-5',
          in: 200_000,
          out: 50_000,
          outcome: 'ok',
        };
        fs.mkdirSync(path.join(d.userData, 'ledger'), { recursive: true });
        fs.writeFileSync(path.join(d.userData, 'ledger', `${day()}.jsonl`), `${JSON.stringify(line)}\n`);
      },
      uiState: SYSTEM_THEME,
    },
  });

  test('a login on an API key shows what was spent today, labelled an estimate, and the panel keeps its height', async ({
    page,
    harness,
  }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await startClaudeChat(page, 'hello there');
    await expect(page.getByRole('main').getByText('fake-claude: hello there', { exact: true })).toBeVisible();
    await expect(ring(page)).toBeVisible();
    // the reading is asked for when the ring is pointed at, so it is there when the panel opens
    await ring(page).hover();
    await page.waitForTimeout(1000);
    await ring(page).click();
    const spent = panel(page).getByTestId('spend-today');
    await expect(spent).toHaveText(/^\$1\.3\d$/, { timeout: 2000 });
    await expect(panel(page).getByText("Estimate at list price, from this computer's requests.", { exact: true })).toBeVisible();
    // the line is in the panel from its first paint; the panel's lazily loaded context part settles, and then nothing moves
    const height = async () => (await panel(page).boundingBox())!.height;
    let last = -1;
    await expect
      .poll(
        async () => {
          const now = await height();
          const still = now === last;
          last = now;
          return still;
        },
        { intervals: [700], timeout: 10_000 },
      )
      .toBe(true);
    const settled = last;
    await page.waitForTimeout(2500);
    expect(await height()).toBe(settled);
    await expect(spent).toHaveText(/^\$1\.3\d$/);
    await shootBoth(page, harness.app, 'composer-spend-today');
  });
});
