// A card that comes while the person types: the rest of the sentence (its spaces, numbers and Enter) allows nothing, the words before
// it stay in the box, and once the keys are quiet Enter answers. The card once gave its Allow the focus, and the next Space pressed it.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

/** Each fake asks for its command once `ask` exists; `allowed` is what it hears back when the person allows it. */
const CASES = [
  {
    harnesses: 'claude' as const,
    name: 'Claude Code',
    text: 'please RUNCMDLATER',
    ask: 'fake-claude.jsonl.ask',
    allowed: (h: Harness) =>
      h.claudeLog().some((e) => e.msg?.type === 'control_response' && JSON.stringify(e.msg).includes('"behavior":"allow"')),
  },
  {
    harnesses: 'codex' as const,
    name: 'Codex',
    text: 'please CRASH',
    ask: 'fake-codex.jsonl.ask',
    allowed: (h: Harness) => h.codexLog().some((e) => e.method === null && e.response?.result?.decision === 'accept'),
  },
];

for (const c of CASES)
  test.describe(c.name, () => {
    test.use({ harnesses: c.harnesses });

    test(`typing on as ${c.name}'s card comes allows nothing; Enter does once the keys are quiet`, async ({ page, harness }) => {
      const card = page.locator('.approval-card');
      await composer(page).fill(c.text);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

      await composer(page).click();
      await page.keyboard.type('and then ');
      fs.writeFileSync(path.join(harness.dir, c.ask), '');
      // an ordinary pace, looking after every few words, until the card stands where the box was
      while (!(await card.count())) {
        await page.keyboard.type('run 2 more ', { delay: 20 });
        expect(c.allowed(harness), 'a typed key allowed the command').toBe(false);
      }
      await expect(card).toBeVisible();
      await page.keyboard.type('checks 1 2 3 on it', { delay: 30 });
      await page.keyboard.press('Enter');
      await page.keyboard.press('ControlOrMeta+Enter');

      // half a second for an answer to go out, and a second for the keys to be quiet
      await page.waitForTimeout(1500);
      await expect(card).toContainText(`Allow ${c.name} to run this command?`);
      expect(c.allowed(harness)).toBe(false);

      await page.keyboard.press('Enter');
      await expect(card).toHaveCount(0);
      await expect.poll(() => c.allowed(harness)).toBe(true);
      // the words typed up to the card are back in the box
      await expect(composer(page)).toHaveText(/^and then r/);
    });

    test(`words waiting in the box as ${c.name}'s card comes: the Enter that would send them allows nothing`, async ({ page, harness }) => {
      const card = page.locator('.approval-card');
      await composer(page).fill(c.text);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

      await composer(page).click();
      await page.keyboard.type('and then the docs');
      // longer ago than the typing itself holds a card back
      await page.waitForTimeout(1500);
      fs.writeFileSync(path.join(harness.dir, c.ask), '');
      await card.waitFor();
      await page.keyboard.press('Enter');

      await page.waitForTimeout(1500);
      await expect(card).toContainText(`Allow ${c.name} to run this command?`);
      expect(c.allowed(harness)).toBe(false);
      await page.keyboard.press('Enter');
      await expect.poll(() => c.allowed(harness)).toBe(true);
      await expect(composer(page)).toHaveText('and then the docs');
    });
  });
