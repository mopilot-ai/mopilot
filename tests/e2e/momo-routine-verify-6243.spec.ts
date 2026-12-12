// Real-app proof for #6243/#6369 (momo.routineCards): a routine's result reaches MoMo's main chat as a note, not a
// message, and the note costs zero model turns of its own. The routine declares no source, so this spec needs only
// this PR's own feature, independent of #6347's preflight. Two things are proven: (1) the note's own ancestor turn
// was already in the chat before the run (shared/chatNotes.mjs withChatNotes splices into an existing turn, never
// making one); (2) the fake Claude CLI was invoked exactly once more by the end of the run — the routine's own
// isolated run — and not twice, which a model call for the note itself would make it. (1) alone cannot catch that:
// a second call that happened to land in the same turn (or against a different chat this view does not show) would
// still pass it, so the two checks are independent, not redundant.
import { test, expect } from './fixtures/app';
import { goToMomoSettings, momoChat, momoChatSession, momoNav, openMomo } from './fixtures/momo';

const PROPOSE = {
  name: 'Daily check',
  prompt: 'Say hello.',
  time: '09:00',
};

test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1' } });

test('a routine’s result is a note with no model turn of its own', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await openMomo(page);
  await expect(momoNav(page).getByRole('button', { name: 'Chat', exact: true })).toBeVisible();
  await expect(
    momoChat(page)
      .getByText(/fake-claude: /)
      .first(),
  ).toBeVisible({ timeout: 30_000 });

  const { chat, send } = await momoChatSession(page);
  await send(`CUCALL momo_routine_propose ${JSON.stringify(PROPOSE)}`);
  await expect(chat.getByText(/Proposed the routine “Daily check”/)).toBeVisible({ timeout: 30_000 });

  await goToMomoSettings(page, 'Routines');
  const card = page.getByRole('region', { name: 'Daily check', exact: true });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(card.getByText('Needs your approval')).toHaveCount(0);

  await page.evaluate(async () => {
    await (window as any).native.momoPrefs.set('routines.quietHours', null);
  });
  const at = new Date(Date.now() + 70_000);
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = card.getByRole('form', { name: 'Edit Daily check' });
  await form.getByLabel('Time').fill(`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Period' : 'Control+Period');
  await momoNav(page).getByRole('button', { name: 'Chat', exact: true }).click();

  // a note is spliced into an EXISTING turn's items (shared/chatNotes.mjs withChatNotes), never creating one of its
  // own; momoChat(page) resolves against the DOM, so this is only meaningful once the Chat tab is the one showing
  const turnIds = () =>
    momoChat(page)
      .locator('[data-turn-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-turn-id')));
  const turnIdsBefore = await turnIds();
  // every invocation of the fake CLI with an actual turn's prompt (not a version/auth probe) is one line in this
  // log, across every chat the app has open; a stream-json argv with its own --session-id= marks a fresh invocation
  // the same way. A composer's prewarm handshake (electron/harness/claude/prewarm.cjs, shared.prewarm) also spawns a
  // stream-json CLI ahead of any send, but its argv carries no --session-id= (the chat supplies one, and the rest of
  // its settings, over the protocol once it takes the prewarmed process) — excluding it keeps this count to only the
  // invocations this spec means to prove, not every stream-json spawn.
  const turnsStarted = () =>
    harness
      .claudeLog()
      .filter(
        (e: any) =>
          e.kind === 'argv' &&
          e.argv?.includes?.('stream-json') &&
          e.argv.some((a: any) => typeof a === 'string' && a.startsWith('--session-id=')),
      ).length;
  const startsBefore = turnsStarted();

  const note = momoChat(page).locator('[data-routine="Daily check"]');
  await expect
    .poll(
      async () => {
        await harness.app.evaluate(() => (globalThis as any).__schedulerAdvance(0));
        return note.count();
      },
      { timeout: 150_000, intervals: [5_000] },
    )
    .toBeGreaterThan(0);
  await expect(note).toContainText('“Daily check” ·');
  await page.screenshot({ path: test.info().outputPath('verify-6243-result-note.png') });

  const noteTurnId = await note.evaluate((el) => el.closest('[data-turn-id]')?.getAttribute('data-turn-id') ?? null);
  expect(noteTurnId, 'the note lands inside a turn').not.toBeNull();
  expect(turnIdsBefore, 'the result reaches MoMo’s main chat as a note, not a message: an existing turn, not a new one').toContain(
    noteTurnId,
  );

  // exactly one more CLI invocation by now: the routine's own isolated run. Writing the note itself cost none.
  expect(turnsStarted() - startsBefore, 'the note costs zero model turns of its own, beyond the routine’s own run').toBe(1);
});
