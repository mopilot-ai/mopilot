// CUJ paired-device-batch: another MoPilot paired with this Mac (Settings → Computer access) browses here with a batch and a script. What a device may never do (search this Mac's browsing history, run its own JavaScript in a page) is refused as a step just as it is alone: nothing runs, nobody is asked, and the access log names it.
// CUJ paired-device-codex-quit: on a Mac whose Codex cannot run, a paired device's Claude chat browses here undisturbed, and the card it answers names Claude Code, not Codex.
// e2e-covers: electron/computerAccess/allowlist.cjs electron/computerAccess/host.cjs electron/capabilities/contract/stepRules.cjs electron/capabilities/browser/hostBatch.cjs electron/app/computerAccess.cjs electron/session/controller.cjs
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

const { ClientConnection } = createRequire(__filename)('../../electron/computerAccess/clientConnection.cjs');
const { newKeyPair } = createRequire(__filename)('../../electron/computerAccess/handshake.cjs');
const { parseOffer } = createRequire(__filename)('../../electron/computerAccess/offer.cjs');

// this Mac's list of paired devices is sealed with the keychain, which the hosted Linux runners do not have
test.skip(process.platform !== 'darwin', 'computer access keeps its devices sealed with the keychain');

let server: http.Server;
let site = '';
/** Requests only JavaScript run in the page makes. */
let ran = 0;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/ran') ran++;
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Site page</title><h1>Site page</h1>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test.use({
  seed: {
    files: (d) => {
      const db = new DatabaseSync(path.join(d.userData, 'browser-history.sqlite'));
      db.exec(
        "CREATE TABLE urls (url TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', visit_count INTEGER NOT NULL DEFAULT 0, typed_count INTEGER NOT NULL DEFAULT 0, last_visit INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'local')",
      );
      db.prepare('INSERT INTO urls (url, title, visit_count, last_visit) VALUES (?, ?, 3, ?)').run(
        'https://private-bank.example.test/accounts',
        'Private bank accounts',
        Date.now(),
      );
      db.close();
    },
  },
});

/** Computer access as Settings asks main for it. */
const accessOf =
  (page: Page) =>
  (method: string, ...args: unknown[]): Promise<any> =>
    page.evaluate(([m, a]) => (window as any).native.computerAccess[m as string](...(a as unknown[])), [method, args] as const);

/** Another computer, paired with this Mac for the in-app browser: the person turns computer access on and shows the pairing code. */
async function pairedDevice(page: Page) {
  const access = accessOf(page);
  await access('setEnabled', true);
  await expect.poll(async () => !!(await access('state')).host?.listening).toBe(true);
  const offer = parseOffer((await access('startPairing')).text);
  const device = new ClientConnection({
    url: `ws://127.0.0.1:${offer.port}/mopilot-access`,
    identity: newKeyPair(),
    pair: { name: 'Studio Mac', secret: offer.secret, fingerprint: offer.fingerprint },
  });
  await device.connect();
  const paired = device.paired();
  await expect.poll(async () => (await access('state')).host?.request?.name).toBe('Studio Mac');
  await access('answerPairing', true, { browser: true });
  await paired;
  /** The cards this Mac sent to the device, where a person says yes to each. */
  const cards: any[] = [];
  device.on('approval', (m: any) => {
    cards.push(m.approval);
    device.answer(m.approval.id, { decision: 'allow', scope: 'chat', level: 'write' });
  });
  /** A tool call of a Claude Code chat on the device. */
  const call = async (tool: string, args: object) => {
    const r = await device.call({ chat: 'remote-chat', turn: 'turn-1', harness: 'claude', human: true, tool, args });
    return { ok: r.ok, code: r.error?.code ?? null, text: `${JSON.stringify(r.content)} ${r.error?.message ?? ''}` };
  };
  return { device, cards, call };
}

test('paired-device-batch: a paired device browses in a batch, and its history search and page JavaScript are refused inside a batch and a script as they are alone', async ({
  page,
}) => {
  const access = accessOf(page);
  const { device, cards, call } = await pairedDevice(page);
  try {
    const batch = (...actions: { name: string; input: object }[]) => call('browser_batch', { actions });

    // what a device may do still works in one call
    const browse = await batch({ name: 'browser_navigate', input: { url: site } }, { name: 'browser_get_page_text', input: {} });
    expect(browse.ok, browse.text).toBe(true);
    expect(browse.text).toContain('Site page');

    // the history of this Mac's own browser
    const history = { query: 'private-bank' };
    expect(await call('browser_history_search', history)).toMatchObject({ ok: false, code: 'not_allowed' });
    const searched = await batch({ name: 'browser_history_search', input: history });
    expect(searched.ok, searched.text).toBe(false);
    expect(searched.text).toContain('browser_history_search is not something this device may use on this Mac');
    expect(searched.text).not.toContain('Private bank accounts');

    // its own JavaScript in a page: refused before anyone is asked
    const asked = cards.length;
    const js = { text: "fetch('/ran')" };
    expect(await call('browser_javascript_exec', js)).toMatchObject({ ok: false, code: 'not_allowed' });
    const stepped = await batch({ name: 'browser_javascript_exec', input: js });
    const scripted = await call('browser_script', { code: "return await tab.evaluate(() => fetch('/ran').then(() => document.title));" });
    for (const r of [stepped, scripted])
      expect(r.text).toContain('browser_javascript_exec is not something this device may use on this Mac');
    expect(cards.length, 'no card for a refused step').toBe(asked);
    expect(ran, 'no script ran in the page').toBe(0);

    // Settings' access log names what was refused, alone or inside another call
    const refused = ((await access('log', 100)) as any[]).filter((e) => e.event === 'refused').map((e) => e.tool);
    expect(refused.filter((t) => t === 'browser_history_search')).toHaveLength(2);
    expect(refused.filter((t) => t === 'browser_javascript_exec')).toHaveLength(3);
  } finally {
    device.close();
  }
});

test.describe('on a Mac whose Codex cannot run', () => {
  test.use({ harnesses: 'claude' });

  test('paired-device-codex-quit: Codex quitting here never ends a paired device’s call, and its card names the chat’s own harness', async ({
    page,
  }) => {
    const { device, cards, call } = await pairedDevice(page);
    try {
      const works = async (tool: string, args: object, says = '') => {
        const r = await call(tool, args);
        expect(r.ok, `${tool}: ${r.text}`).toBe(true);
        expect(r.text).toContain(says);
      };
      await works('browser_navigate', { url: site });
      // Codex is started, and quits, a few times while the device's call is at work
      const working = works('browser_computer', { action: 'wait', duration: 5 }, 'Waited 5 seconds');
      const quits = await page.evaluate(async () => {
        const { codex } = (window as any).native;
        const seen: string[] = [];
        for (let i = 0; i < 4; i++) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          await new Promise<void>((resolve) => {
            const off = codex.onStatus((status: any) => {
              if (status.kind !== 'error' && status.kind !== 'exit') return;
              off();
              seen.push(status.kind);
              resolve();
            });
            void codex.start();
          });
        }
        return seen.length;
      });
      expect(quits).toBe(4);
      await working;
      await works('browser_get_page_text', {}, 'Site page');
      // the site card the person on the device answered
      expect(cards.map((c) => [c.method, c.sourceHarness])).toEqual([['sage/browserOrigin', 'claude']]);
    } finally {
      device.close();
    }
  });
});
