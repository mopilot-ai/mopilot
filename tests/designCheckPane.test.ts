// design_check with the real show_pane (electron/capabilities/tools/paneTools.cjs) behind it: a checked design's first page reaches the window showing the chat, named under the chat's folder as the chat names it (a linked folder too), and a cancelled check reports that nothing was shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { registerPaneTools } = require('../electron/capabilities/tools/paneTools.cjs');
const { registerDesignTools, showVia } = require('../electron/capabilities/tools/designTools.cjs');
const { DesignService } = require('../electron/design/service.cjs');

/** A project with a design in it, reached directly and through a link. */
function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'design-pane-')));
  const site = path.join(root, 'designs', 'site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'design.json'), JSON.stringify({ v: 1, type: 'design', title: 'Site', pages: ['index.html'] }));
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>Site</h1>');
  const linked = `${root}-link`;
  fs.symlinkSync(root, linked);
  return { root, linked };
}

function setup(folder: string, answer: (req: any) => any = () => ({ outcome: 'shown' })) {
  const ipcMain = new EventEmitter();
  const sent: any[] = [];
  const wc: any = Object.assign(new EventEmitter(), {
    id: 1,
    isCrashed: () => false,
    send: (channel: string, rid: number, req: any) => {
      sent.push(req);
      queueMicrotask(() => ipcMain.emit(`${channel}:reply`, {}, rid, answer(req)));
    },
  });
  const win = { webContents: wc, isDestroyed: () => false, isFocused: () => true };
  const viewedBy = new Map<number, any>([[1, { visible: ['c'], primary: 'c', focused: 'c' }]]);
  const r = new Registry();
  const owner = (ctx: any) => (ctx.segmentId === 'seg' ? ctx.chatId : null);
  registerPaneTools(r, {
    owner,
    viewedBy,
    windows: () => [win],
    projectOf: async () => folder,
    approveTerminal: async () => false,
    ipcMain,
    replyMs: 1000,
  });
  registerDesignTools(r, {
    design: new DesignService({ userDir: fs.mkdtempSync(path.join(os.tmpdir(), 'design-pane-lib-')) }),
    owner,
    projectOf: async () => folder,
    anchor: () => 'ask',
    enabled: () => true,
    show: showVia(r),
  });
  return { r, sent };
}

test('a checked design opens in the window showing the chat, under the folder as the chat names it', async () => {
  const { root, linked } = project();
  for (const folder of [root, linked]) {
    const t = setup(folder);
    const res = await t.r.invoke('c', 'seg', 'design_check', { path: 'designs/site' });
    assert.equal(
      res.content[0].text,
      `Design "Site" (design, 1 page). No problems.\nShowing ${path.join('designs', 'site', 'index.html')} beside the chat.`,
    );
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].op, 'show_pane');
    assert.equal(t.sent[0].pane, 'file');
    // a linked folder keeps its own name: the window opens the same tab the model's own show_pane would
    assert.equal(t.sent[0].path, path.join(folder, 'designs', 'site', 'index.html'));
  }
});

test("show_pane's own reason reaches the model when the window shows nothing", async () => {
  const { root } = project();
  const t = setup(root, () => ({ outcome: 'not_focused' }));
  const res = await t.r.invoke('c', 'seg', 'design_check', { path: 'designs/site' });
  assert.match(res.content[0].text, /No problems\.\nThis session is in split view, and the side pane belongs to the focused session/);
});

test('a check already cancelled asks the window for nothing; one cancelled while it answers stops waiting', async () => {
  const { root } = project();
  const t = setup(root);
  const ac = new AbortController();
  ac.abort();
  const said = await showVia(t.r)({ chatId: 'c', segmentId: 'seg', signal: ac.signal }, 'designs/site/index.html');
  assert.equal(said, "Didn't show designs/site/index.html: the check was cancelled.");
  assert.deepEqual(t.sent, []);
  // cancelled after the request went out: the window may show it, the model hears it wasn't confirmed
  const late = new AbortController();
  const slow = setup(root, (req) => (late.abort(), { outcome: 'shown', req }));
  const lateSaid = await showVia(slow.r)({ chatId: 'c', segmentId: 'seg', signal: late.signal }, 'designs/site/index.html');
  assert.match(lateSaid, /^Couldn't show designs\/site\/index\.html beside the chat: /);
});
