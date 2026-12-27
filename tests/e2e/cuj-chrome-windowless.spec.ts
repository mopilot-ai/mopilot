// CUJ chrome-windowless on Claude Code and Codex, with Google Chrome and MoPilot's real extension (#3714): Chrome keeps running with no window open and the extension still in it, and a chat's first step in
// the user's Chrome opens its page, in a new window of its own, instead of failing with "No current window". Chrome is held here by its --no-startup-window; where it lets go of the extension, cuj-chrome-wakes.
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { quoteSite, stepOpens } from './fixtures/chromeStep';

let site: Awaited<ReturnType<typeof quoteSite>>;
test.beforeAll(async () => {
  site = await quoteSite();
});
test.afterAll(() => site.close());

test.describe.configure({ timeout: 180_000 });

for (const [kind, name] of [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
] as const)
  test.describe(name, () => {
    test.use({ harnesses: kind });
    test(`chrome-windowless on ${name}: with no Chrome window open, the first step opens its page in a new window`, async ({
      page,
      harness,
      launchChrome,
    }) => {
      await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
      const chrome = await launchChrome({ windowless: true });
      await pairWithAllow(page, chrome);
      // the user closes Chrome's last window
      for (const p of chrome.context.pages()) await p.close();
      await expect.poll(() => chrome.context.pages().length, { timeout: 15_000 }).toBe(0);
      expect(await chrome.running()).toBe(true);
      await stepOpens(page, harness, chrome, kind, site.url);
      expect((await chrome.targets()).filter((t) => t.type === 'page').map((t) => t.url)).toEqual([site.url]);
    });
  });
