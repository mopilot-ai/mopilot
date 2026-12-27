// The journey of a message cut off by quitting MoPilot before the agent did anything (#6462, quit-cut-turn-stopped*.spec.ts): the app is killed, opened again, and the chat reads Stopped once; the next message works.
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { expect, type Harness } from './app';
import { shootBoth } from './shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });

export async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  const button = page.locator('.send-btn[aria-label="Send"]');
  await expect(button).toBeEnabled();
  await button.click();
}

function descendants(pid: number): number[] {
  let kids: number[] = [];
  try {
    kids = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    /* pgrep exits 1 when there are none */
  }
  return kids.flatMap((k) => [...descendants(k), k]);
}

/** The app dies as in a crash (no before-quit); the harness processes it left go too. */
async function killHard(h: Harness) {
  const pid = h.app.process().pid!;
  const closed = new Promise<void>((r) => h.app.once('close', () => r()));
  const left = descendants(pid);
  process.kill(pid, 'SIGKILL');
  // at once: Playwright's close waits for the pipes the harness processes (Claude Code's) still hold
  for (const p of left) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
  await closed;
}

/**
 * Sends `message`, kills the app and opens it again at once: the chat says Stopped once, nothing of another app, and can be written in. Retry
 * sends the message again, which is answered with `retried` (null: the agent holds it again, and it is stopped). Then `after` gets `reply`.
 */
export async function quitCutJourney(harness: Harness, o: { message: string; retried: string | null; reply: string; shot: string }) {
  await expect(harness.page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await send(harness.page, o.message);
  // the message is in the chat and the agent has it, doing nothing yet
  await expect(transcript(harness.page).getByText(o.message, { exact: true })).toBeVisible();
  await harness.page.waitForTimeout(2000);

  await killHard(harness);
  await harness.relaunch();
  const p = harness.page;
  await p.locator('[data-sidebar-chat]').first().click();
  await expect(transcript(p).getByText(o.message, { exact: true })).toHaveCount(1);
  await expect(transcript(p).locator('.worked-for')).toHaveText('Stopped');
  await expect(stop(p)).toHaveCount(0);
  await expect(transcript(p).getByText('Stopped', { exact: true })).toHaveCount(1);
  // its transcript was written seconds ago, yet no other app runs it: the box is free, and the look every 4 seconds announces nobody
  await expect(p.locator('[data-placeholder="This chat is running in another app"]')).toHaveCount(0);
  await p.waitForTimeout(5000);
  await expect(p.getByText(/another( Codex)? app/i)).toHaveCount(0);
  await expect(transcript(p).locator('.worked-for')).toHaveText('Stopped');
  await shootBoth(p, harness.app, o.shot);

  await p.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(transcript(p).getByText(o.message, { exact: true })).toHaveCount(2);
  if (o.retried) await expect(transcript(p).getByText(o.retried, { exact: true })).toBeVisible();
  else await stop(p).click();
  await expect(stop(p)).toHaveCount(0);

  await send(p, 'after the restart');
  await expect(transcript(p).getByText(o.reply, { exact: true })).toBeVisible();
  await expect(transcript(p).locator('.worked-for', { hasText: /^Stopped$/ })).toHaveCount(1);
}
