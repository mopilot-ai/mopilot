// opencode 2.x's woken session (#6260): a finished background shell wakes it after its prompt answered, and it works and replies
// with no prompt running. That work shows as a turn of its own, after the turn that ended, with its own reply and its own
// Edited card counting the one line it added, and its sidebar row shows working; it ends once it goes quiet instead of
// leaving the chat working for good.
// e2e-covers: electron/harness/acp/lateWork.cjs shared/acpItems/editChanges.mjs src/session/chatRowState.ts
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

test.describe('work an ACP harness does after its prompt', () => {
  test.skip(process.platform !== 'darwin', 'ACP admission requires macOS');
  test.use({ harnesses: 'none', acp: { opencode: {} }, seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } } });

  test('is a turn of its own with its own reply and edit count, and it ends', async ({ page, harness }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1024, height: 682 });
    const repo = path.join(harness.dir, 'home', 'work', 'late');
    fs.mkdirSync(repo, { recursive: true });
    const file = path.join(repo, 'notes.txt');
    fs.writeFileSync(file, Array.from({ length: 20 }, (_, i) => `line ${i + 1}\n`).join(''));
    await harness.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
    }, repo);
    await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill(`WAKE ${file}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const main = page.getByRole('main');
    const first = main.getByText(`fake-acp: WAKE ${file}`, { exact: true });
    const woke = main.getByText('fake-acp woke: checks passed', { exact: true });
    await expect(first).toBeVisible();
    await expect(woke).toBeVisible();
    // two turns, each with its own reply in view: the woken work did not fold the first reply away
    const turnOf = (reply: typeof first) => reply.locator('xpath=ancestor::*[@data-turn-id][1]').getAttribute('data-turn-id');
    const [firstTurn, lateTurn] = [await turnOf(first), await turnOf(woke)];
    expect(firstTurn).toBeTruthy();
    expect(lateTurn).toMatch(/^late-/);
    // while it works the chat's sidebar row shows the working dot, though its own turn has ended (#6290)
    // (the chat lists twice: under its project and in the recent chats)
    const dot = page.locator('[data-sidebar-chat] .row-status .row-dot');
    await expect(dot.first()).toHaveClass(/\brow-dot working\b/);
    await page.screenshot({ path: testInfo.outputPath('late-work-row-dot.png') });
    // it goes quiet and ends (15 s with nothing new from the harness): nothing is left working
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 45_000 });
    await expect(dot).toHaveCount(0, { timeout: 45_000 });
    await expect(main.getByText(/^Working for/)).toHaveCount(0);
    await expect(first).toBeVisible();
    await expect(woke).toBeVisible();
    // its edit, sent as the whole file before and after, counts the one line it added
    const edited = main.locator(`[data-turn-id="${lateTurn}"] .edited-card`);
    await expect(edited).toContainText('notes.txt');
    await expect(edited.getByRole('button', { name: 'View changes to 1 file' }).locator('.edited-stats')).toHaveText('+1 -0');
    await page.screenshot({ path: testInfo.outputPath('late-work-turn.png') });
  });
});
