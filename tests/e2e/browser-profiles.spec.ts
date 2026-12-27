// Named browser profiles in the real app: a second sign-in in "Work", picked for one chat, that the agent browses
// in and is told about, opened beside Default, deleted with its tabs, and Default unchanged after a restart.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: SYSTEM_THEME });

let server: http.Server;
let base = '';
/** Echoes who the browser's cookie says it is; `?as=name` signs in. */
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const as = new URL(req.url!, 'http://x').searchParams.get('as');
    const who = as ?? /\bwho=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'nobody';
    res.writeHead(200, {
      'content-type': 'text/html',
      'cache-control': 'no-store',
      ...(as ? { 'set-cookie': `who=${as}; Max-Age=86400; Path=/` } : {}),
    });
    // a path names the page, so two tabs signed in alike can be told apart
    const path = new URL(req.url!, 'http://x').pathname.slice(1);
    const title = `who: ${who}${path ? ` ${path}` : ''}`;
    res.end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const profileButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Browser profile: ${name}`, exact: true }).filter({ visible: true });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function settingsBrowser(page: Page, harness: any) {
  await sendAppCommand(harness, 'settings');
  await page.locator('.side-row', { hasText: 'Browser' }).click();
}

/** the titles of the pages showing the site, sorted */
const sitePages = (harness: any) =>
  harness.app.evaluate(
    ({ webContents }: any, base: string) =>
      webContents
        .getAllWebContents()
        .filter((w: any) => w.getURL().startsWith(base) && !w.isLoading())
        .map((w: any) => w.getTitle())
        .sort(),
    base,
  ) as Promise<string[]>;

test('profiles: separate sign-ins, one per chat, the agent browses in it, and deleting takes its tabs', async ({ page, harness }) => {
  const pages = () => sitePages(harness);
  const open = (path = '') => sendAppCommand(harness, 'open-browser-tab', `${base}${path}`);

  await send(page, 'Open a page for me');
  await expect(page.locator('.assistant-message').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  // no profile yet: no button in the toolbar
  await open('?as=personal');
  await expect.poll(pages).toEqual(['who: personal']);
  await expect(page.getByRole('button', { name: /^Browser profile:/ })).toHaveCount(0);

  await settingsBrowser(page, harness);
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByRole('textbox', { name: 'Profile name' }).fill('Work');
  await page.getByRole('textbox', { name: 'Profile name' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Clear data', exact: true })).toBeVisible();
  await shootBoth(page, harness.app, 'browser-profiles-settings');
  await page.locator('.side-row', { hasText: 'Back to app' }).click();

  await profileButton(page, 'Default').click();
  await shootBoth(page, harness.app, 'browser-profiles-menu');
  // "Work" under "This chat uses" is the checkable one
  await page.getByRole('menuitemcheckbox', { name: 'Work' }).click();
  await expect(page.getByText('New tabs in this chat use Work. Open tabs keep theirs.')).toBeVisible();

  // a new tab of this chat is in Work: signed out, then signed in as someone else
  await open();
  await expect(profileButton(page, 'Work')).toBeVisible();
  // its name and its arrow stand in one line
  const middle = async (part: string) => {
    const at = (await profileButton(page, 'Work').locator(part).boundingBox())!;
    return at.y + at.height / 2;
  };
  expect(Math.abs((await middle('.browser-profile-name')) - (await middle('svg')))).toBeLessThan(2);
  await expect.poll(pages).toEqual(['who: nobody', 'who: personal']);
  await open('?as=work');
  await expect.poll(pages).toContain('who: work');
  await shootBoth(page, harness.app, 'browser-profiles-toolbar');

  // the agent browses in the chat's profile and is told its name
  await send(
    page,
    [
      `CUCALL mcp__mopilot_browser__navigate {"url":"${base}"}`,
      'CUCALL mcp__mopilot_browser__get_page_text {}',
      'CUCALL mcp__mopilot_browser__tabs_context {}',
    ].join('\n'),
  );
  await pickScope(page.locator('.sage-approval'), /Allow in this chat/);
  const transcript = page.getByRole('main');
  await expect(transcript).toContainText('who: work');
  await expect(transcript).toContainText('[profile: Work]');
  await expect(transcript).toContainText('New tabs open in the profile \u201cWork\u201d. Only the user can change it.');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  // the same page in Default is still personal
  await open();
  await profileButton(page, 'Work').click();
  await page.getByRole('menuitem', { name: 'Default', exact: true }).click();
  await expect(profileButton(page, 'Default')).toBeVisible();
  await expect.poll(async () => (await pages()).filter((t) => t === 'who: personal').length).toBe(2);

  // from the toolbar straight to the profiles, far down the page
  await profileButton(page, 'Default').click();
  await page.getByRole('menuitem', { name: 'Manage profiles…' }).click();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete \u201cWork\u201d and all its data?' });
  await shootBoth(page, harness.app, 'browser-profiles-delete');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear data', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await pages()).filter((t) => t !== 'who: personal')).toEqual([]);

  await harness.relaunch();
  await harness.page.locator('[data-sidebar-chat]').first().click();
  await open();
  await expect.poll(pages).toContain('who: personal');
  expect(await pages()).not.toContain('who: nobody');
});

test('profiles: a pinned tab comes back in the profile it was opened in, whatever the chat has picked since', async ({ page, harness }) => {
  const open = (path: string) => sendAppCommand(harness, 'open-browser-tab', `${base}${path}`);
  const tab = (name: string) => harness.page.locator(`.tb-tabs .tb-tab[aria-label="${name}"]`);
  const pin = async (name: string) => {
    await tab(name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin tab', exact: true }).click();
    await expect(tab(name)).toHaveClass(/pinned/);
  };

  await send(page, 'Open a page for me');
  await expect(page.locator('.assistant-message').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  const chat = await page.locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat');

  // signed in as personal and pinned before any profile exists
  await open('?as=personal');
  await expect.poll(() => sitePages(harness)).toEqual(['who: personal']);
  await open('mine');
  await expect.poll(() => sitePages(harness)).toContain('who: personal mine');
  await pin('who: personal mine');

  await settingsBrowser(page, harness);
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByRole('textbox', { name: 'Profile name' }).fill('Work');
  await page.getByRole('textbox', { name: 'Profile name' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Clear data', exact: true })).toBeVisible();
  await page.locator('.side-row', { hasText: 'Back to app' }).click();
  await profileButton(page, 'Default').click();
  await page.getByRole('menuitemcheckbox', { name: 'Work' }).click();

  await open('?as=work');
  await expect.poll(() => sitePages(harness)).toContain('who: work');
  await open('theirs');
  await expect.poll(() => sitePages(harness)).toContain('who: work theirs');
  await pin('who: work theirs');

  // the chat picks Default again: the open tabs keep theirs, also after a reload and a restart
  await profileButton(page, 'Work').click();
  await page.getByRole('menuitemcheckbox', { name: 'Default' }).click();

  const cameBack = async (now: Page) => {
    await now.locator(`[data-sidebar-chat="${chat}"]`).first().click();
    await sendAppCommand(harness, 'open-changes');
    for (const [name, profile] of [
      ['who: personal mine', 'Default'],
      ['who: work theirs', 'Work'],
    ]) {
      await tab(name).click();
      await expect(profileButton(now, profile)).toBeVisible();
      await expect.poll(() => sitePages(harness)).toContain(name);
    }
  };
  await page.reload();
  await cameBack(page);
  await harness.relaunch();
  await cameBack(harness.page);
  await shootBoth(harness.page, harness.app, 'browser-profiles-pinned-back');
});
