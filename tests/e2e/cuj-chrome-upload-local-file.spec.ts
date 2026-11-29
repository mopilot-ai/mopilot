// CUJ chrome-upload-local-file on Claude Code, with Google Chrome and MoPilot's real extension: the agent attaches a video from the chat's upload folder to a page's file input, though Chrome refuses the extension file access (#5871); the page gets the whole file, its name and type, and a change event.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'the harness reaches MoPilot’s tools through sage-mcp, which builds only on macOS');

// a page that reports what its file input received, as a site's upload form reads it
const PAGE = `<!doctype html><title>Upload a video</title>
<input type="file" id="video" aria-label="Video">
<script>
document.getElementById('video').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  const text = await f.text();
  document.documentElement.dataset.got = [f.name, f.type, f.size, text.slice(-24)].join('|');
});
</script>`;
let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/upload`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});
test.describe.configure({ timeout: 300_000 });
test.use({ harnesses: 'claude' });

test('chrome-upload-local-file on Claude Code: a file from the upload folder reaches the page without file-URL access', async ({
  page,
  harness,
  launchChrome,
}) => {
  const chrome = await launchChrome();
  // An unpacked extension gets file-URL access by default; one from the store (the user's) has none and, asking for no
  // site access, can't be given it. Turn it off as chrome://extensions would, before pairing (Chrome reloads the extension).
  const settings = await chrome.context.newPage();
  await settings.goto('chrome://extensions');
  const dev = `(globalThis.chrome.developerPrivate)`;
  await settings.evaluate(`${dev}.updateExtensionConfiguration({ extensionId: ${JSON.stringify(chrome.id)}, fileAccess: false })`);
  await expect
    .poll(() => settings.evaluate(`${dev}.getExtensionInfo(${JSON.stringify(chrome.id)}).then((i) => i.fileAccess.isActive)`))
    .toBe(false);
  // Chrome leaves an unpacked extension disabled after that reload: enable it again (as the page's switch would), then
  // open the welcome page the reload closed. Not ENABLED: the poll says why (state and disable reasons).
  const id = JSON.stringify(chrome.id);
  await expect
    .poll(
      () =>
        settings.evaluate(`(async () => {
          const i = await ${dev}.getExtensionInfo(${id});
          if (i.state === 'ENABLED') return 'ENABLED';
          await globalThis.chrome.management.setEnabled(${id}, true).catch(() => ${dev}.reload(${id}, { failQuietly: true }));
          return i.state + ' ' + JSON.stringify(i.disableReasons);
        })()`),
      { timeout: 20_000 },
    )
    .toBe('ENABLED');
  await settings.goto(`chrome-extension://${chrome.id}/options.html#welcome`);
  const welcome = await pairWithAllow(page, chrome);
  const front = await chrome.context.newPage();
  await front.goto(site);
  const side = await chrome.sidePanel(welcome, front);
  await expect.poll(() => side.inPanel(`document.getElementById('tab-title')?.textContent`), { timeout: 30_000 }).toBe('Upload a video');
  await completePanelFirstRun(side);
  await expect.poll(() => side.inPanel(`document.getElementById('harness')?.options.length`)).toBeGreaterThan(0);
  // the precondition of the bug: Chrome gives MoPilot's extension no file-URL access
  expect(await welcome.evaluate(() => (globalThis as any).chrome.extension.isAllowedFileSchemeAccess())).toBe(false);
  const tabId = await welcome.evaluate(
    async (url) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url).id as number,
    site,
  );

  const send = (tool: string, args: object) =>
    side.inPanel(`(() => {
    const harness = document.getElementById('harness'); harness.value = 'claude'; harness.dispatchEvent(new Event('change'));
    const input = document.getElementById('text'); input.value = ${JSON.stringify(`CUCALL mcp__mopilot_chrome__${tool} ${JSON.stringify(args)}`)};
    input.dispatchEvent(new Event('input')); document.getElementById('composer').requestSubmit();
  })()`);
  const state = () =>
    side.inPanel(`({ cards: document.getElementById('cards')?.textContent ?? '',
    rows: document.getElementById('rows')?.textContent ?? '', error: document.getElementById('error')?.textContent ?? '' })`) as Promise<{
      cards: string;
      rows: string;
      error: string;
    }>;
  const appCard = page.locator('.sage-approval');
  /**
   * Waits until `done` holds for the panel, answering each permission or confirmation card on the way with its first
   * allow: the panel's own, or the app's when the panel only offers "Answer in MoPilot".
   */
  const until = async (done: (s: { rows: string }) => boolean, what: string) => {
    await expect
      .poll(
        async () => {
          const s = await state();
          if (done(s)) return 'done';
          // a real press: an irreversible one (an upload) is held for the panel's one second, a script click is ignored
          if (s.cards)
            await side
              .click('#cards button[data-choice]:not([data-choice="deny"])', /can't be undone/.test(s.cards) ? 1_500 : undefined)
              .catch(() => {});
          const inApp = (await appCard.count()) ? await appCard.first().innerText() : '';
          if (inApp)
            await appCard
              .first()
              .getByRole('button', { name: /^Allow/ })
              .first()
              .click({ timeout: 2_000 })
              .catch(() => {});
          return `${what}: cards=${JSON.stringify(s.cards.slice(0, 300))} app=${JSON.stringify(inApp.slice(0, 300))} error=${JSON.stringify(s.error)} rows=${JSON.stringify(s.rows.slice(-300))}`;
        },
        { timeout: 60_000, intervals: [500] },
      )
      .toBe('done');
  };

  // the chat's upload folder: tabs_context_mcp makes it (capabilities/browser-uploads/<chat>) before naming it
  await send('tabs_context_mcp', {});
  await until((s) => /reads only from here/.test(s.rows), 'upload folder');
  const root = path.join(harness.env.MOPILOT_USER_DATA, 'capabilities', 'browser-uploads');
  const chats = fs.readdirSync(root);
  expect(chats).toHaveLength(1);
  const uploads = path.join(root, chats[0]);
  // a video over one transfer chunk (4 MB), with a tail the page reports back
  const tail = 'END-OF-MOPILOT-TEST-CLIP';
  const clip = Buffer.concat([Buffer.alloc(5 * 1024 * 1024 + 321, 'a'), Buffer.from(tail)]);
  fs.writeFileSync(path.join(uploads, 'clip.mp4'), clip);

  await send('read_page', { tabId, filter: 'interactive' });
  await until((s) => /ref_\d+/.test(s.rows), 'input ref');
  const ref = /ref_\d+/.exec((await state()).rows)![0];

  await send('file_upload', { tabId, ref, paths: ['clip.mp4'] });
  await until((s) => /Set 1 file on/.test(s.rows) || /couldn't hand|Allow access to file URLs/.test(s.rows), 'upload result');
  const rows = (await state()).rows;
  expect(rows).not.toMatch(/couldn't hand|Allow access to file URLs/);
  await expect
    .poll(() => front.evaluate(() => document.documentElement.dataset.got), { timeout: 30_000 })
    .toBe(`clip.mp4|video/mp4|${clip.length}|${tail}`);
});
