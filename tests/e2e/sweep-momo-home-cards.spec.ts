// Bug bash 2026-12-26: each button of the home's chat rows and approval cards is pressed on the scripted home, and its own result is read.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoRow, momoSetupDone } from './fixtures/momo';
import { fixtureView } from '../../src/components/momo/home/homeFixtures';
import type { MomoView } from '../../shared/momoView';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

const REFUSED = 'MoMo can’t do that yet.';
const views = (page: Page) => page.getByRole('navigation', { name: 'MoMo views' });

/** Opens MoMo's chat on the fixture view as `change` leaves it. */
async function open(page: Page, change: (view: MomoView) => void) {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('momo.homeUi', 'ipc'));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await momoRow(page).click();
  await expect(views(page)).toBeVisible({ timeout: 30_000 });
  const view = fixtureView();
  change(view);
  await page.evaluate(async (next) => {
    const home = (window as any).native.momoHome;
    await home.devSetView(null);
    await home.devSetView(next);
  }, view);
}

const approval = (view: MomoView) => (view.chat.find((r) => r.kind === 'approval') as any).approval;

test('an approval card: Edit, Cancel, Save and Don’t send each answer', async ({ page }) => {
  await open(page, () => {});
  const card = page.getByTestId('momo-card-card-1');
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  const box = card.getByRole('textbox', { name: 'Message' });
  await box.fill('Shorter.');
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect(card).toContainText('the $48k price holds');
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  await box.fill('Shorter.');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toContainText(REFUSED);
  await expect(box).toHaveValue('Shorter.');
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();
  await card.getByRole('button', { name: 'Don’t send' }).click();
  await expect(card).toContainText(REFUSED);
});

test('a closed card: Ask again and the fix it offers each answer', async ({ page }) => {
  await open(page, (view) => {
    const base = approval(view);
    view.chat = [
      { kind: 'approval', id: 'r1', at: Date.now(), approval: { ...base, id: 'gone', expiresAt: Date.now() - 1000 } },
      {
        kind: 'approval',
        id: 'r2',
        at: Date.now(),
        approval: {
          ...base,
          id: 'broke',
          status: 'failed',
          failure: { cause: 'Gmail refused it.', fix: { id: 'sign-in-agent:studio:Claude Code', label: 'Sign in on Studio' } },
        },
      },
    ] as MomoView['chat'];
  });
  const gone = page.getByTestId('momo-card-gone');
  await gone.getByRole('button', { name: 'Ask again' }).click();
  await expect(gone).toContainText(REFUSED);
  const broke = page.getByTestId('momo-card-broke');
  await broke.getByRole('button', { name: 'Sign in on Studio' }).click();
  await expect(broke.getByRole('alert')).toBeVisible();
});

test('the brief and reply rows: Left out, Hide, Start, Not needed, a suggestion’s Undo and See rule', async ({ page }) => {
  await open(page, (view) => {
    view.chat.push({
      kind: 'assistant',
      id: 'a3',
      at: Date.now(),
      text: 'Another delivery.',
      source: null,
      whyTold: null,
      notNeeded: { suggestion: { ruleId: 'r-deliveries', text: 'Deliveries will stay quiet.' } },
    } as MomoView['chat'][number]);
  });
  await page.getByRole('button', { name: 'Left out: 1. See' }).click();
  await expect(page.getByText('Your Muji package shipped').first()).toBeVisible();
  const offer = page.getByText('Draft the reply with the quote for 200 seats?');
  const refusals = page.getByText(REFUSED);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(refusals.first()).toBeVisible();
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(refusals.first()).toBeVisible();
  await expect(offer).toBeVisible();
  const before = await refusals.count();
  await page.getByRole('button', { name: 'Not needed' }).click();
  await expect(refusals).toHaveCount(before + 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(refusals).toHaveCount(before + 2);
  await page.getByRole('button', { name: 'See rule' }).click();
  await expect(views(page).getByRole('button', { name: 'Rules', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('a message of unsure delivery: Check again and Copy text', async ({ page, harness }) => {
  await open(page, (view) => {
    view.chat = [{ kind: 'user', id: 'turn-1', at: Date.now(), text: 'Attach the quote.', delivery: 'not-sure' }] as MomoView['chat'];
  });
  const row = page.getByTestId('momo-row-turn-1');
  await row.getByRole('button', { name: 'Copy text' }).click();
  await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Attach the quote.');
  await row.getByRole('button', { name: 'Check again' }).click();
  await expect(row.getByRole('alert')).toBeVisible();
});
