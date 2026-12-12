// The menu-bar item itself with app.menuStatus on (electron/app/menu.cjs): its status rows above Show, redrawn as chats move, and nothing left running once the item goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { NOW, chat, find, flush, labels, world } from './support/menuStatusKit.ts';

const require = createRequire(import.meta.url);
const { SETTLE_MS } = require('../electron/app/menuStatus.cjs');
const { NEEDS_SHOWN } = require('../electron/app/menuStatusItems.cjs');
const { createMenus } = require('../electron/app/menu.cjs');
const { initFlags } = require('../electron/platform/flags.cjs');

test('the tray shows the rows above Show while the switch is on', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-status-flags-'));
  tc.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const flags = initFlags({
    file: path.join(dir, 'flags.json'),
    url: null,
    channel: () => 'dev',
    version: '0',
    override: { 'app.menuStatus': true },
  });
  tc.after(() => {
    flags.stop();
    initFlags({ file: path.join(dir, 'flags.json'), url: null, channel: () => 'dev', version: '0' }).stop();
  });
  const w = world({ c: chat({ title: 'C' }) });
  let menu: any[] = [];
  let shown = false;
  class Tray {
    constructor() {
      shown = true;
    }
    setToolTip() {}
    setContextMenu(m: any[]) {
      menu = m;
    }
    on() {}
    destroy() {
      shown = false;
    }
  }
  const sent: unknown[][] = [];
  let front = 0;
  const menus = createMenus({
    Menu: { buildFromTemplate: (items: any[]) => items, setApplicationMenu: () => {} },
    Tray,
    nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
    globalShortcut: {},
    shell: {},
    BrowserWindow: { getFocusedWindow: () => null },
    APP_NAME: 'MoPilot',
    isDev: false,
    isWin: false,
    live: w.live,
    win: {
      windows: new Set(),
      mainWindow: () => null,
      createWindow: () => {},
      showMainWindow: async () => void front++,
      commandMainWindow: async (...a: unknown[]) => void sent.push(a),
      toggleMini: () => {},
    },
    notice: () => {},
  });
  menus.setTray(true);
  assert.equal(shown, true);
  assert.deepEqual(labels(menu).slice(0, 3), ['Running 1', '-', 'Show MoPilot']);
  await flush();
  clock.advance(SETTLE_MS);
  assert.ok(find(menu, /^Claude Code {3}62% left/), 'the read usage redraws the item');
  w.chats.c.questions = [{}];
  w.state.publish({ chatId: 'c', rev: 2, patch: { questions: [{}] } });
  clock.advance(SETTLE_MS);
  assert.equal(menu[0].label, 'Needs you');
  menu[1].click();
  assert.deepEqual(sent, [['open-chat', 'c']]);
  w.live.menuStatus.usageChanged();
  for (let i = 0; i <= NEEDS_SHOWN; i++) w.chats[`more${i}`] = chat({ title: `More ${i}`, questions: [{}] });
  menus.refreshTray();
  find(menu, '2 more…').click();
  assert.equal(front, 1);
  menus.setTray(false);
  assert.equal(shown, false);
  assert.equal(clock.pending, 0);
});
