// Presses a button that closes its own page (Share on the extension's page, Close tab on a blocked one) or hides its window (Quick Chat's), which may be gone before Playwright's click is over: that it went is what counts.
import { expect, type Locator } from '@playwright/test';

export async function pressAway(button: Locator, timeout: number) {
  const [went, pressed] = await Promise.allSettled([button.page().waitForEvent('close', { timeout }), button.click({ timeout })]);
  if (went.status === 'rejected') throw pressed.status === 'rejected' ? pressed.reason : went.reason;
}

/** A hidden window never answers the press that hid it, so only that answer may be missing: the spec checks that the window went. */
export const pressHides = (button: Locator) =>
  button.click({ timeout: 10_000 }).catch((e) => expect(String(e)).toContain('performing click action'));
