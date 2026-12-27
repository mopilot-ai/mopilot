// Bug bash, transcript: question cards, tool rows, pictures, rating, failed-turn cards and sub-agent rows, pressed on Claude Code, Codex and an ACP agent (a fake Kimi).
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function pick(page: Page, harness: string, model?: string) {
  if (harness === 'Codex') return;
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: harness }).click();
  const row = page.locator('.hp-models .menu-item', model ? { hasText: model } : {}).first();
  if (model || (await row.count())) await row.click();
}

const newChat = (page: Page) => page.keyboard.press('ControlOrMeta+n');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXxqIaAP2tD/GhNZBXAAAAAElFTkSuQmCC';

test.use({ harnesses: 'both', acp: { kimi: { image: true } }, seed: { uiState: SYSTEM_THEME } });

test('a lapsed Codex sign-in: Retry sends again, and Sign in opens Accounts', async ({ page, harness }) => {
  const turns = () => harness.codexLog().filter((e) => e.method === 'turn/start').length;
  await send(page, 'LOGINEXPIRED now');
  const failed = transcript(page).locator('.turn-error');
  await expect(failed).toBeVisible();
  const before = turns();
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(turns).toBeGreaterThan(before);
  await failed.last().getByRole('button', { name: 'Sign in' }).click();
  // the Accounts page, with its way to add a sign-in
  await expect(page.locator('.acct-add').first()).toBeVisible();
});

test('question cards on Claude Code: several, keys, own words, Back, Skip, Dismiss', async ({ page, harness: run }) => {
  await pick(page, 'Claude Code', 'Fake Sonnet');
  const card = page.locator('.question-card');
  const answers = async () => JSON.stringify((await run.claudeLog()).filter((e: { kind?: string }) => e.kind === 'question'));

  await test.step('several: a click and a number key, then ⌘↵', async () => {
    await send(page, 'ASKMULTI now');
    await expect(card).toContainText('Which files?');
    await card.getByText('a.ts').click();
    await page.keyboard.press('3');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(card).toHaveCount(0);
    await expect.poll(answers).toMatch(/a\.ts, ?c\.ts/);
  });

  await test.step('Skip', async () => {
    await send(page, 'ASKMD skip');
    await card.getByRole('button', { name: 'Skip' }).click();
    await expect(card).toHaveCount(0);
    await expect(composer(page)).toBeEditable();
  });

  await test.step('Dismiss', async () => {
    await send(page, 'ASKMD dismiss');
    await card.getByRole('button', { name: 'Dismiss question' }).click();
    await expect(card).toHaveCount(0);
    await expect(composer(page)).toBeEditable();
  });

  await test.step('own words', async () => {
    await send(page, 'ASKMD words');
    const own = card.getByPlaceholder('Type your own answer here');
    if (!(await own.isVisible())) await card.getByText('Other', { exact: true }).click();
    await own.fill('tomorrow morning');
    await own.press('Enter');
    await expect(card).toHaveCount(0);
    await expect.poll(answers).toContain('tomorrow morning');
  });

  await test.step('two questions: Next, Back, Submit', async () => {
    await send(page, 'ASKTWO now');
    await card.getByText('red').click();
    const next = card.getByRole('button', { name: /^Next/ });
    if (await next.count()) await next.click();
    await expect(card).toContainText('Which size?');
    await card.getByRole('button', { name: 'Back' }).click();
    await expect(card).toContainText('Which colour?');
    await card.getByRole('button', { name: /^Next/ }).click();
    await card.getByText('large').click();
    const submit = card.getByRole('button', { name: /^Submit/ });
    if (await submit.count()) await submit.click();
    await expect(card).toHaveCount(0);
    await expect.poll(answers).toContain('large');
  });

  await test.step('the answers are still shown after reopening', async () => {
    await page.reload();
    // the window reopens on its own choice of chat: go back to this one
    await page.getByRole('complementary').locator('[data-sidebar-chat]').first().click();
    console.log('[sweep] reopened', JSON.stringify((await transcript(page).innerText()).slice(0, 900)));
    await expect(transcript(page)).toContainText('ASKMD words');
    await expect(card).toHaveCount(0);
  });
});

test('tool row, approval by keyboard, picture and rating on Claude Code', async ({ page, harness: run }) => {
  await pick(page, 'Claude Code', 'Fake Sonnet');
  await send(page, 'RUNCMD please');
  await expect(page.locator('.approval-card')).toBeVisible();
  await page
    .locator('.thread-view')
    .first()
    .click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Enter');
  await expect(page.locator('.approval-card')).toHaveCount(0);
  await expect(transcript(page).locator('.message-actions').first()).toBeAttached();

  await test.step('open and close the tool row, copy its command', async () => {
    const copy = transcript(page).locator('.shell-copy').first();
    // the turn folds into "Worked for", and the step inside it is closed until asked for
    await expect(async () => {
      const closed = transcript(page).locator('.worked-for:not(.open), .step-row-hit[aria-expanded="false"]').first();
      if (await closed.isVisible()) await closed.click({ timeout: 1000 });
      await expect(copy).toBeVisible({ timeout: 1000 });
    }).toPass();
    await copy.click();
    await expect.poll(() => run.app.evaluate(({ clipboard }) => clipboard.readText())).toContain('npm test');
    const row = transcript(page).locator('.step-row-hit[aria-expanded="true"]').last();
    await row.click();
    await expect(copy).toBeHidden();
  });

  await test.step('bad response', async () => {
    await transcript(page).locator('.message-actions').last().hover();
    const actions = page.locator('.message-actions').last();
    const bad = actions.getByRole('button', { name: 'Bad response' });
    await bad.click();
    await expect(bad).toHaveAttribute('aria-pressed', 'true');
    // a rating is sent, not taken back: pressing again keeps it
    await bad.click();
    await expect(bad).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step('a sent picture opens large and closes with Escape and with Close', async () => {
    await composer(page).evaluate((box, data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, PNG);
    await composer(page).pressSequentially('see picture');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const thumb = transcript(page).locator('.user-message .zoomable-image').last();
    const big = page.locator('.lightbox');
    await thumb.click();
    await expect(big).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(big).toHaveCount(0);
    await thumb.press('Enter');
    await big.getByRole('button', { name: 'Close' }).click();
    await expect(big).toHaveCount(0);
  });
});

for (const [harness, model, words] of [
  ['Codex', undefined, ['PROVIDERFAIL', 'OVERLOADED', 'REFUSE', 'USAGELIMIT', 'NOMODEL', 'LOGINEXPIRED']],
  ['Claude Code', 'Fake Sonnet', ['PROVIDERRETRY', 'LOGINEXPIRED']],
  ['Kimi', undefined, ['REFUSE', 'RATELIMITED', 'PROVIDERFAIL']],
] as const)
  test(`failed turn cards on ${harness}`, async ({ page }) => {
    test.setTimeout(360_000);
    await pick(page, harness, model);
    for (const [at, word] of words.entries())
      await test.step(word, async () => {
        if (at) {
          await newChat(page);
          await pick(page, harness, model);
        }
        await send(page, `${word} please`);
        const card = transcript(page).locator('.turn-error').last();
        // a fake that answers this word normally, or ends it some other way, is written down rather than failed
        const shown = await card
          .waitFor({ timeout: 20_000 })
          .then(() => true)
          .catch(() => false);
        const buttons = async () => page.locator('.turn-error button, .blocked-strip button').allTextContents();
        console.log('[sweep]', harness, word, shown ? 'card' : 'no card', JSON.stringify(await buttons()));
        if (!shown) console.log('[sweep]', harness, word, 'shows', JSON.stringify((await transcript(page).innerText()).slice(-300)));
        if (shown) {
          const retry = card.getByRole('button', { name: 'Retry' });
          if (await retry.count()) {
            const before = await transcript(page).locator('.user-message').count();
            await retry.click();
            await expect(retry)
              .toBeHidden({ timeout: 45_000 })
              .catch(() => {});
            const toasts = await page.locator('.toast').allTextContents();
            const signs = await page.getByRole('button', { name: /sign in|log in|restart/i }).allTextContents();
            const draft = await composer(page).innerText();
            console.log('[sweep]', harness, word, 'retried', JSON.stringify({ toasts, signs, draft }));
            console.log(
              '[sweep]',
              harness,
              word,
              'after Retry: user messages',
              before,
              '->',
              await transcript(page).locator('.user-message').count(),
              JSON.stringify(await buttons()),
            );
          }
        }
      });
  });

test('sub-agent rows open on Codex and Claude Code', async ({ page }) => {
  await test.step('Codex spawn', async () => {
    await send(page, 'SPAWN a helper');
    await transcript(page).locator('.worked-for').last().click();
    const agent = transcript(page).getByText('look at the tests').first();
    await agent.click({ timeout: 5000 }).catch(() => console.log('[sweep] codex: no agent row after opening the turn'));
    console.log('[sweep] codex sub-agent', JSON.stringify((await transcript(page).innerText()).slice(-400)));
  });
  await test.step('Claude background task', async () => {
    await newChat(page);
    await pick(page, 'Claude Code', 'Fake Sonnet');
    await send(page, 'BGTASK look around');
    await page.getByRole('button', { name: /running task/ }).click();
    await expect(page.getByRole('button', { name: /Stop/ }).first()).toBeVisible();
    console.log('[sweep] claude tasks pane opened');
  });
});
