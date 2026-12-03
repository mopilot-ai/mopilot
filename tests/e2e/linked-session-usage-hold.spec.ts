// A new linked session on a harness nearly out of usage waits in the real app (flag sessions.headroomHold, on in development): its card says what is left, and nothing is sent to it.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { codexCliLogin } from './fixtures/codexAccounts';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const background =
  'This independent linked task belongs to the user’s current request. Preserve its assigned scope and report its own result to the parent session.';
const call = (tool: string, args: object) => `CUCALL ${tool} ${JSON.stringify(args)}`;

function journal(h: Harness): any {
  try {
    return JSON.parse(fs.readFileSync(path.join(h.dir, 'userData', 'orchestration.json'), 'utf8'));
  } catch {
    return {};
  }
}

// the CLI's own sign-in, as a real one leaves it: usage is only ever known of a login
test.use({ harnesses: 'both', seed: { files: codexCliLogin } });

test('a session started on a nearly spent harness waits, and its card says why', async ({ page, harness }, testInfo) => {
  const heading = page.getByRole('heading', { name: 'What should we build?' });
  await expect(heading).toBeVisible();
  // a Codex turn reports its 5-hour window 96% used (fake-codex-trouble.mjs)
  await composer(page).fill('WARNSPENT check');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript(page).getByText('fake-codex: WARNSPENT check', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(heading).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await composer(page).fill(
    `Start a separate session on Codex for this task CUSTEPS\n${call('start_session', {
      initiation: 'user_asked',
      context: 'fresh',
      use_worktree: false,
      harness: 'codex',
      title: 'Held audit',
      prompt: 'Carry out the held audit',
      background,
      paths: ['audit.md'],
    })}`,
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const card = transcript(page).locator('.session-card');
  await expect(card).toHaveAttribute('data-state', 'waiting', { timeout: 30_000 });
  await expect(card).toContainText('Waits for usage: 4% left');
  await page.screenshot({ path: testInfo.outputPath('held-for-usage.png') });
  const [[id, dependant]] = Object.entries<any>(journal(harness).dependants);
  expect(dependant.usage.left).toBe(4);
  expect(Object.keys(journal(harness).children)).toEqual([id]);
  const turns = () => JSON.stringify(harness.codexLog().filter((e) => e.method === 'turn/start'));
  expect(turns()).not.toContain('Carry out the held audit');
  // the user's own click starts it all the same
  await transcript(page).getByRole('button', { name: 'Start now' }).click();
  await expect.poll(turns, { timeout: 30_000 }).toContain('Carry out the held audit');
  await expect(card).not.toHaveAttribute('data-state', 'waiting');
  await expect(transcript(page).getByRole('button', { name: 'Start now' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('started-now.png') });
});
