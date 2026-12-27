// Settings → Accounts & billing → Estimated cost: including sessions run outside MoPilot shows how far it is, also after leaving
// the page and coming back; Stop keeps what was read and says the totals are not whole; the next press reads the rest.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { backToApp, openAccounts } from './fixtures/accountsPage';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const SESSIONS = 6;

/** Claude Code transcripts run in a terminal: one priced request each, the first the newest. */
function transcripts(claudeHome: string) {
  const dir = path.join(claudeHome, 'projects', '-outside');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < SESSIONS; i++) {
    const at = new Date(Date.now() - (i + 1) * 60_000);
    const file = path.join(dir, `outside-${i}.jsonl`);
    const usage = { input_tokens: 100_000, output_tokens: 1_000 };
    const message = { id: `outside-${i}`, model: 'claude-opus-4-8', usage };
    fs.writeFileSync(file, `${JSON.stringify({ type: 'assistant', timestamp: at.toISOString(), sessionId: `o${i}`, message })}\n`);
    fs.utimesSync(file, at, at);
  }
}

test.use({ seed: { files: (d) => transcripts(d.claudeHome), uiState: SYSTEM_THEME } });

test('estimated cost: an import of outside sessions shows how far it is, stops, and goes on', async ({ page, harness }) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await openAccounts(page);
  const include = page.getByRole('button', { name: 'Include sessions run outside MoPilot' });
  const total = page.getByTestId('estimated-cost-total');
  const reading = page.getByTestId('estimated-cost-reading');
  await expect(include).toBeEnabled();
  // main reads two transcripts, then waits on the third until the test lets it
  await harness.app.evaluate(() => {
    const nodeFs = process.getBuiltinModule('fs');
    const { PassThrough } = process.getBuiltinModule('stream');
    const real = nodeFs.createReadStream;
    const held: (() => void)[] = [];
    let opened = 0;
    let free = false;
    Object.assign(globalThis, {
      releaseReads: () => {
        free = true;
        for (const go of held.splice(0)) go();
      },
    });
    nodeFs.createReadStream = ((file: string, o: object) => {
      if (free || !/outside-\d\.jsonl$/.test(String(file)) || ++opened <= 2) return real(file, o);
      const out = new PassThrough();
      held.push(() => real(file, o).pipe(out));
      return out;
    }) as typeof real;
  });
  await include.click();
  await expect(reading).toHaveText(`Reading 2 of ${SESSIONS} sessions`);
  await expect(include).toBeDisabled();

  await backToApp(page);
  await openAccounts(page);
  await expect(reading).toHaveText(`Reading 2 of ${SESSIONS} sessions`);
  await reading.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'estimated-cost-reading');

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await harness.app.evaluate(() => (globalThis as unknown as { releaseReads: () => void }).releaseReads());
  await expect(page.getByTestId('estimated-cost-imported')).toHaveText('Stopped. What was read is kept; press again to read the rest.');
  await expect(reading).toBeHidden();
  await expect(page.getByTestId('estimated-cost-partial')).toBeVisible();
  await expect(total).toContainText('for 2 priced requests');
  await shootBoth(page, harness.app, 'estimated-cost-stopped');

  await include.click();
  await expect(total).toContainText(`for ${SESSIONS} priced requests`);
  await expect(page.getByTestId('estimated-cost-imported')).toContainText(`Read ${SESSIONS - 2} new or changed Claude Code transcripts`);
  await expect(page.getByTestId('estimated-cost-partial')).toBeHidden();
  await shootBoth(page, harness.app, 'estimated-cost-whole');
});
