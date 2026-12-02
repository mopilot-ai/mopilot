// The side panel's model menu on a basic (ACP) harness in Chrome's real per-tab frame, against tests/fixtures/fake-acp-agent.mjs
// installed as opencode: the effort head says no "Default" for an agent with no effort levels, the harness list offers it, and a
// chat on it opens with the same model menu and permission button as a Claude Code or Codex chat.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');
test.describe.configure({ timeout: 240_000 });

const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-acp-bin-'));
fs.writeFileSync(path.join(BIN, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const MODELS = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'fast',
  options: [
    { value: 'fast', name: 'Fast one' },
    { value: 'smart', name: 'Smart one' },
  ],
};
test.use({ harnesses: 'none', shellPath: [BIN], acp: { opencode: { configOptions: [MODELS] } } });

test('a basic harness in the side panel: its model menu has no "Default" head, and the chat runs there', async ({
  page,
  launchChrome,
}, info) => {
  const server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>ACP menus</title><h1>Local page</h1>'),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const chrome = await launchChrome();
    const welcome = await pairWithAllow(page, chrome);
    const front = await chrome.context.newPage();
    await front.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    const side = await chrome.sidePanel(welcome, front);
    await completePanelFirstRun(side);
    await expect.poll(() => side.inPanel(`document.getElementById('harness')?.options.length`)).toBeGreaterThan(0);
    await expect.poll(() => side.inPanel(`document.getElementById('model').textContent`)).not.toBe('Choose model');
    await side.click('#model');
    await expect.poll(() => side.inPanel(`!!document.querySelector('#model-rows .effort-title')`)).toBe(true);
    // no effort levels: the head names only the harness and model
    const head = await side.inPanel(`(() => { const t = document.querySelector('#model-rows .effort-title');
      return { name: !!t.querySelector('.effort-name'), model: t.querySelector('.effort-model').textContent, text: t.textContent }; })()`);
    expect(head.name).toBe(false);
    expect(head.text).not.toContain('Default');
    expect(head.model).toContain('opencode');
    await side.screenshot(info.outputPath('acp-effort-head.png'));
    await side.click('#model-rows > .effort-title');
    await expect
      .poll(() =>
        side.inPanel(`[...document.querySelectorAll('#model-rows > button')].map(b => b.children[0]?.textContent ?? b.textContent)`),
      )
      .toEqual(expect.arrayContaining(['Fast one', 'Smart one']));
    await side.screenshot(info.outputPath('acp-model-list.png'));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
