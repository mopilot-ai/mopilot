// MoMo's Outputs (#2139, designs/momo-outputs), on fake Claude Code and fake Codex with MoMo's session under real confinement (no built-in tools; `--tools ""` on Claude Code): the panel's Outputs section starts empty; momo_save_file saves a csv with no approval card and the file appears in the panel; a name with a folder in it is refused and saves nothing; the same name again is a numbered second file; Delete in a file's menu removes it and the empty state comes back.
import fs from 'node:fs';
import { test, expect } from './fixtures/app';
import { sizeViewport } from './fixtures/window';
import { momoChatSession, momoSeed, momoSetupDone, openMomo } from './fixtures/momo';

const save = (args: object) => `CUCALL momo_save_file ${JSON.stringify(args)}`;
const CSV = { name: 'meetings.csv', content: 'title,when\n=HYPERLINK("http://evil.test","x"),Mon\n', note: 'next week' };

for (const harnesses of ['claude', 'codex'] as const) {
  test.describe(`on ${harnesses === 'claude' ? 'Claude Code' : 'Codex'}`, () => {
    test.use({
      harnesses,
      env: { MOPILOT_MOMO_DEV: '1', MOPILOT_FLAGS: 'momo.outputs=1' },
      seed: { ...momoSetupDone, ...momoSeed(harnesses).seed },
    });

    test('a saved file shows in the panel with no card; a path in the name is refused; Delete empties it again', async ({
      page,
      harness,
    }) => {
      test.setTimeout(300_000);
      await sizeViewport(page, harness, 1680, 900);
      await openMomo(page);
      const { chat, send } = await momoChatSession(page);
      const panel = page.getByRole('region', { name: 'MoMo details' });
      await expect(panel.getByRole('heading', { name: 'Outputs' })).toBeVisible();
      await expect(panel.getByText('Files MoMo makes show up here.')).toBeVisible();

      await send(save(CSV));
      await expect(panel.getByRole('button', { name: 'Open meetings.csv' })).toBeVisible({ timeout: 30_000 });
      await expect(chat.locator('[data-kind="momoAction"]')).toHaveCount(0);
      await expect(panel.getByText('Stored on this Mac, not encrypted. Reset MoMo deletes them.')).toBeVisible();
      await expect(panel.getByText('After reading your data')).toHaveCount(0);

      // a folder in the name is refused and nothing is saved
      await send(save({ name: '../escape.md', content: 'x' }));
      await expect(chat.getByText(/The name must be a plain file name/)).toBeVisible({ timeout: 30_000 });
      await expect(panel.getByRole('button', { name: /^Open / })).toHaveCount(1);

      // the same name makes a second file
      await send(save(CSV));
      await expect(panel.getByRole('button', { name: 'Open meetings (2).csv' })).toBeVisible({ timeout: 30_000 });

      // a spreadsheet main builds from rows
      await send(
        `CUCALL momo_save_sheet ${JSON.stringify({
          name: 'budget',
          rows: [
            ['item', 'cost'],
            ['=SUM(A1)', 12],
          ],
        })}`,
      );
      await expect(panel.getByRole('button', { name: 'Open budget.xlsx' })).toBeVisible({ timeout: 30_000 });
      await expect(chat.locator('[data-kind="momoAction"]')).toHaveCount(0);

      // Open, Show in Finder and Save a copy reach the system with the stored file
      const target = `${harness.dir}/copy.csv`;
      await harness.app.evaluate(({ shell, dialog }, to) => {
        const seen: string[] = ((globalThis as any).opened = []);
        shell.openPath = async (file: string) => (seen.push(`open ${file}`), '');
        shell.showItemInFolder = (file: string) => void seen.push(`reveal ${file}`);
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath: to })) as typeof dialog.showSaveDialog;
      }, target);
      const opened = () => harness.app.evaluate(() => ((globalThis as any).opened as string[]).join('\n'));
      await panel.getByRole('button', { name: 'Open meetings.csv' }).click();
      await expect.poll(opened).toMatch(/^open .*meetings\.csv$/m);
      await panel.getByRole('button', { name: 'Actions for meetings.csv' }).click();
      await panel.getByRole('menuitem', { name: /^Show in (Finder|Explorer|folder)$/ }).click();
      await expect.poll(opened).toMatch(/^reveal .*meetings\.csv$/m);
      await panel.getByRole('button', { name: 'Actions for meetings.csv' }).click();
      await panel.getByRole('menuitem', { name: 'Save a copy…' }).click();
      await expect.poll(() => fs.existsSync(target)).toBe(true);

      // past eight files the rest are behind one button
      for (let n = 3; n <= 8; n++) await send(save(CSV));
      const all = panel.getByRole('button', { name: 'Show all 9' });
      await expect(all).toBeVisible({ timeout: 90_000 });
      await all.click();
      await expect(panel.getByRole('button', { name: /^Open / })).toHaveCount(9);
      await panel.getByRole('button', { name: 'Show less' }).click();
      await expect(panel.getByRole('button', { name: /^Open / })).toHaveCount(8);
      await panel.getByRole('button', { name: 'Show all 9' }).click();
      for (let n = 8; n >= 3; n--) {
        const name = `meetings (${n}).csv`;
        await panel.getByRole('button', { name: `Actions for ${name}` }).click();
        await panel.getByRole('menuitem', { name: 'Delete', exact: true }).click();
        await expect(panel.getByRole('button', { name: `Open ${name}` })).toHaveCount(0);
      }

      // Delete, then the empty state
      for (const name of ['budget.xlsx', 'meetings (2).csv', 'meetings.csv']) {
        await panel.getByRole('button', { name: `Actions for ${name}` }).click();
        await panel.getByRole('menuitem', { name: 'Delete', exact: true }).click();
        await expect(panel.getByRole('button', { name: `Open ${name}` })).toHaveCount(0);
      }
      await expect(panel.getByText('Files MoMo makes show up here.')).toBeVisible();
    });
  });
}
