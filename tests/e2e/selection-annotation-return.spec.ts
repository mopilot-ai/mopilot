// An annotation's marker over its quoted reply survives leaving the chat and coming back, and deletes from its own bar.
// e2e-covers: src/components/thread/view/MessageActions.tsx src/components/thread/SelectionToolbar.tsx
import { test, expect } from './fixtures/app';
import { stand } from './fixtures/standIpc';

for (const family of [
  { label: 'Codex', harnesses: 'codex', defaultHarness: 'codex' },
  { label: 'Claude Code', harnesses: 'claude', defaultHarness: 'claude' },
] as const) {
  test.describe(`annotation on ${family.label}`, () => {
    test.use({ harnesses: family.harnesses, seed: { uiState: { prefs: { defaultHarness: family.defaultHarness } } } });

    test('the marker is back after switching chats, and Delete removes the annotation', async ({ harness, page }, testInfo) => {
      const main = page.locator('.main-content');
      const composer = main.getByRole('textbox', { name: 'Message', exact: true });
      await composer.fill('Quote a sentence from this reply.');
      await main.getByRole('button', { name: 'Send', exact: true }).click();
      const source = main.locator('.assistant-message > [data-selection-source]').last();
      await expect(source).toContainText('Quote a sentence');
      await main.getByRole('button', { name: 'Fork chat from here', exact: true }).last().waitFor();
      const comment = page.getByPlaceholder('Add an optional comment…');
      const quote = async () => {
        await source.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const selection = window.getSelection()!;
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
        });
        // the selection's own Reply: each message offers one too
        await page.getByRole('group', { name: 'Selected text actions' }).getByRole('button', { name: 'Reply' }).click();
        await comment.fill('Keep this');
        await comment.press('Enter');
      };
      await quote();
      const marker = page.getByRole('button', { name: 'Edit annotation 1', exact: true });
      await expect(marker).toBeVisible();

      // leave for a new chat and come back: the harness may show the reply again under new item ids
      await page.getByRole('button', { name: 'New chat' }).first().click();
      await expect(marker).toHaveCount(0);
      await page.getByRole('complementary').locator('.thread-row').first().click();
      await expect(source).toContainText('Quote a sentence');
      await expect(main.locator('.selection-chip')).toContainText('1 annotation');
      await expect(marker).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('marker-after-return.png') });

      // the chip's own list edits and removes each annotation
      const popover = page.locator('.selection-pop');
      await main.locator('.selection-chip').hover();
      await popover.getByRole('button', { name: 'Edit annotation 1' }).click();
      await expect(comment).toHaveValue('Keep this');
      await comment.press('Escape');
      await expect(comment).toHaveCount(0);
      await expect(marker).toBeVisible();

      await marker.click();
      await expect(comment).toHaveValue('Keep this');
      // the editor's own microphone records and stops (a test tone, read from window.__voiceTestStream)
      // a runner has no dictation service: main answers that one is there
      await stand(harness, {
        'speech:options': { chain: ['credits'], choices: [] },
        'speech:begin': 'e2e-capture',
        'speech:end': null,
      });
      await page.evaluate(() => {
        const ctx = new AudioContext();
        const tone = ctx.createOscillator();
        const out = ctx.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        (window as unknown as { __voiceTestStream: MediaStream }).__voiceTestStream = out.stream;
      });
      const editorMic = comment.locator('..').getByRole('button', { name: 'Dictate', exact: true });
      await editorMic.click();
      await expect(editorMic).toHaveClass(/recording/);
      await editorMic.click();
      await expect(editorMic).not.toHaveClass(/recording/);
      // an edit saved from the marker is what the marker shows next
      await comment.fill('Keep that');
      await comment.press('Enter');
      await expect(comment).toHaveCount(0);
      await marker.click();
      await expect(comment).toHaveValue('Keep that');
      await page.getByRole('button', { name: 'Delete annotation', exact: true }).click();
      await expect(comment).toHaveCount(0);
      await expect(marker).toHaveCount(0);
      await expect(main.locator('.selection-chip')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('after-delete.png') });

      // and the chip's list removes one by its number
      await quote();
      await main.locator('.selection-chip').hover();
      await popover.getByRole('button', { name: 'Delete annotation 1' }).click();
      await expect(main.locator('.selection-chip')).toHaveCount(0);
      await expect(marker).toHaveCount(0);
    });
  });
}
