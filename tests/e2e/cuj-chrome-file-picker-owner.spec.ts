// CUJ chrome-file-picker-owner on Claude Code, with Google Chrome and MoPilot's real extension: while MoPilot holds the tab, the person's own click on "Add media" opens Chrome's picker (MoPilot doesn't take it), and the agent's own upload shows on its cursor as "Attaching “clip.mp4”" (#5923).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'the harness reaches MoPilot’s tools through sage-mcp, which builds only on macOS');

// an upload form as X's composer has it: a visible "Add media" button that clicks the file input for the person
const PAGE = `<!doctype html><title>Compose a post</title>
<button id="add" style="position:absolute;left:40px;top:40px;width:160px;height:48px">Add media</button>
<input type="file" id="media" aria-label="Media" style="position:absolute;left:40px;top:120px">
<script>
document.getElementById('add').addEventListener('click', () => document.getElementById('media').click());
document.getElementById('media').addEventListener('change', (e) => {
  document.documentElement.dataset.got = [...e.target.files].map((f) => f.name + ':' + f.size).join(',');
});
</script>`;
let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/compose`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});
test.describe.configure({ timeout: 300_000 });
test.use({ harnesses: 'claude' });

test("chrome-file-picker-owner on Claude Code: the person's click opens Chrome's picker while MoPilot holds the tab; the agent's pick shows on its cursor", async ({
  page,
  harness,
  launchChrome,
}, testInfo) => {
  const chrome = await launchChrome();
  const welcome = await pairWithAllow(page, chrome);
  const front = await chrome.context.newPage();
  await front.goto(site);
  const side = await chrome.sidePanel(welcome, front);
  await expect.poll(() => side.inPanel(`document.getElementById('tab-title')?.textContent`), { timeout: 30_000 }).toBe('Compose a post');
  await completePanelFirstRun(side);
  await expect.poll(() => side.inPanel(`document.getElementById('harness')?.options.length`)).toBeGreaterThan(0);
  const tabId = await welcome.evaluate(
    async (url) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url).id as number,
    site,
  );
  /** One turn of the fake agent: each [tool, args] is one call, in order. */
  const sendTurn = (...calls: [string, object][]) =>
    side.inPanel(`(() => {
    const harness = document.getElementById('harness'); harness.value = 'claude'; harness.dispatchEvent(new Event('change'));
    const input = document.getElementById('text'); input.value = ${JSON.stringify(calls.map(([tool, args]) => `CUCALL mcp__mopilot_chrome__${tool} ${JSON.stringify(args)}`).join('\n'))};
    input.dispatchEvent(new Event('input')); document.getElementById('composer').requestSubmit();
  })()`);
  const send = (tool: string, args: object) => sendTurn([tool, args]);
  const state = () =>
    side.inPanel(`({ cards: document.getElementById('cards')?.textContent ?? '',
    rows: document.getElementById('rows')?.textContent ?? '', error: document.getElementById('error')?.textContent ?? '' })`) as Promise<{
      cards: string;
      rows: string;
      error: string;
    }>;
  /** Waits until `done` holds for the panel, answering each card on the way with a real press (held for an irreversible one). */
  const until = async (done: (s: { rows: string }) => boolean, what: string) => {
    await expect
      .poll(
        async () => {
          const s = await state();
          if (done(s)) return 'done';
          if (s.cards)
            await side
              .click('#cards button[data-choice]:not([data-choice="deny"])', /can't be undone/.test(s.cards) ? 1_500 : undefined)
              .catch(() => {});
          return `${what}: cards=${JSON.stringify(s.cards.slice(0, 300))} error=${JSON.stringify(s.error)} rows=${JSON.stringify(s.rows.slice(-300))}`;
        },
        { timeout: 60_000, intervals: [500] },
      )
      .toBe('done');
  };

  // the agent takes the tab up: the chat's upload folder, and a clip in it for later
  await send('tabs_context_mcp', {});
  await until((s) => /reads only from here/.test(s.rows), 'upload folder');
  const root = path.join(harness.env.MOPILOT_USER_DATA, 'capabilities', 'browser-uploads');
  const uploads = path.join(root, fs.readdirSync(root)[0]);
  fs.writeFileSync(path.join(uploads, 'clip.mp4'), Buffer.alloc(2048, 'v'));

  // 1. the person clicks "Add media" between the agent's actions, with MoPilot's debugger still on the tab: Chrome's
  // picker opens for them (Playwright stands in for the person answering it), and MoPilot never takes the chooser
  await front.waitForTimeout(2_500); // past the 1.5 s an agent action keeps choosers
  const [chooser] = await Promise.all([front.waitForEvent('filechooser', { timeout: 15_000 }), front.click('#add')]);
  await chooser.setFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('picked by hand') });
  await expect.poll(() => front.evaluate(() => document.documentElement.dataset.got)).toBe('mine.txt:14');
  const seen = (await state()).rows.length;
  await send('read_page', { tabId, filter: 'interactive' });
  await until((s) => s.rows.length > seen && /ref_\d+/.test(s.rows.slice(seen)), 'read after the person picked');
  const after = (await state()).rows.slice(seen);
  expect(after, 'MoPilot holds no chooser of the person’s').not.toMatch(/file chooser open/);

  // 2. the agent attaches the clip: it reaches the input, and the cursor names it where a picker would have been
  const ref = [...after.matchAll(/textbox "Media" \[(ref_\d+)\]|button "Media" \[(ref_\d+)\]|"Media"[^[]*\[(ref_\d+)\]/g)]
    .flatMap((m) => m.slice(1))
    .find(Boolean);
  expect(ref, after).toBeTruthy();
  // the cursor and the control frame go when the agent's turn ends: a wait in the same turn keeps them for the screenshot
  await sendTurn(['file_upload', { tabId, ref, paths: ['clip.mp4'] }], ['computer', { tabId, action: 'wait', duration: 5 }]);
  // frames of the page while the turn runs, from the moment the agent starts (the label shows while it attaches)
  const overlay: string[] = [];
  let shooting = true;
  const shots = (async () => {
    // bounded by time, not by turns (tests/tickCountWait.invariant.test.ts)
    for (let i = 0, stop = Date.now() + 15_000; shooting && Date.now() < stop; i++) {
      overlay.push(
        await front.evaluate(() => {
          const host = document.querySelector('mopilot-agent-cursor') as HTMLElement | null;
          return host ? `on ${getComputedStyle(host).display} ${host.getBoundingClientRect().width}` : 'none';
        }),
      );
      await front.screenshot({ path: testInfo.outputPath(`agent-pick-${String(i).padStart(2, '0')}.png`) });
      await front.waitForTimeout(250);
    }
  })();
  await until((s) => /Set 1 file on/.test(s.rows.slice(seen)), 'agent upload');
  await expect.poll(() => front.evaluate(() => document.documentElement.dataset.got)).toBe('clip.mp4:2048');
  await front.waitForTimeout(1_500);
  shooting = false;
  await shots;
  await testInfo.attach('overlay', { body: overlay.join('\n'), contentType: 'text/plain' });
  // MoPilot's overlay is on the page while the agent attaches the file
  expect(
    overlay.some((o) => o.startsWith('on')),
    overlay.join(' | '),
  ).toBe(true);
});
