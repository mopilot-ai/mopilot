// CUJ chrome-wakes on a Mac (#6757), with Google Chrome and MoPilot's real extension: MoPilot for a Mac offers its extension to every Chrome profile, and Chrome keeps it turned off there until the user takes it.
// The user goes on in a profile with only that offer; an agent's next step still wakes the extension in the profile that has it. Without an offer this runs on Linux and Windows (cuj-chrome-wakes.spec.ts).
// e2e-covers: electron/capabilities/browser/chromeProfileExtension.cjs electron/capabilities/browser/chromeExternalInstall.cjs
import fs from 'node:fs';
import path from 'node:path';
import edition from '../../shared/edition.json';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { inAnotherProfile, quoteSite, stepOpens } from './fixtures/chromeStep';

test.skip(process.platform !== 'darwin', 'only MoPilot for a Mac offers its extension to every Chrome profile');

let site: Awaited<ReturnType<typeof quoteSite>>;
test.beforeAll(async () => {
  site = await quoteSite();
});
test.afterAll(() => site.close());

test.describe.configure({ timeout: 240_000 });
test.use({ harnesses: 'codex' });

test("chrome-wakes on a Mac: with only MoPilot's offer in the profile used last, the next step opens its page in the extension's own profile", async ({
  page,
  harness,
  launchChrome,
  profile,
}) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const chrome = await launchChrome();
  await pairWithAllow(page, chrome);
  await chrome.keepExtension();
  const mail = `${site.url}mail`;
  const { pages, other } = await inAnotherProfile(chrome, profile.dir, mail);

  // Chrome fetches the offered extension for that profile, and writes down which profile was used last, some seconds later
  const read = (...file: string[]) => JSON.parse(fs.readFileSync(path.join(profile.dir, ...file), 'utf8'));
  const there = () => {
    try {
      const { extensions } = read('Profile 1', 'Secure Preferences');
      return [read('Local State').profile.last_used, extensions.settings[edition.desktop.chromeWebStoreId].disable_reasons];
    } catch {
      return 'not written yet';
    }
  };
  await expect
    .poll(there, { message: "Chrome gets MoPilot's offer from the Web Store for the second profile", timeout: 90_000 })
    .toEqual(['Profile 1', [8192]]);

  await stepOpens(page, harness, chrome, 'codex', `${site.url}quote`);
  const inOwn = async () => (await pages()).filter((t) => t.profile !== other).map((t) => t.url);
  await expect.poll(inOwn).toEqual([`${site.url}quote`]);
  expect((await pages()).filter((t) => t.profile === other).map((t) => t.url)).toEqual([mail]);
});
