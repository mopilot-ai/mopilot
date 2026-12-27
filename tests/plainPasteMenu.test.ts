// Edit → Paste and Match Style (⌥⇧⌘V on a Mac) is the composer's plain paste: the menu sends paste-plain to the focused window; Windows and Linux have no such item, as Chromium pastes on Ctrl+Shift+V there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const PORT = require.resolve('../electron/platform/ports/electronApi.cjs');
const MENU = require.resolve('../electron/app/menu.cjs');

function editMenu(isWin: boolean, focused: () => any = () => null) {
  let template: any[] = [];
  const sent: unknown[][] = [];
  const win = { webContents: { send: (...args: unknown[]) => sent.push(args) } };
  // the focused page comes from the app's Electron port: stand one in for the menu module to load
  const saved = [PORT, MENU].map((p) => require.cache[p]);
  require.cache[PORT] = {
    id: PORT,
    filename: PORT,
    loaded: true,
    exports: { api: { webContents: { getFocusedWebContents: focused } } },
  } as any;
  delete require.cache[MENU];
  const { createMenus } = require('../electron/app/menu.cjs');
  const menus = createMenus({
    Menu: { buildFromTemplate: (t: any[]) => t, setApplicationMenu: (t: any[]) => void (template = t) },
    Tray: class {},
    nativeImage: {},
    globalShortcut: {},
    shell: { openExternal: () => undefined },
    BrowserWindow: { getFocusedWindow: () => win },
    APP_NAME: 'MoPilot',
    isDev: false,
    isWin,
    win: {
      windows: new Set([win]),
      mainWindow: () => win,
      createWindow() {},
      showMainWindow: async () => {},
      commandMainWindow: async () => {},
      toggleMini() {},
    },
    live: {},
    notice: () => {},
  });
  menus.buildMenu();
  [PORT, MENU].forEach((p, i) => (saved[i] ? (require.cache[p] = saved[i]) : delete require.cache[p]));
  return { items: template.find((m) => m.label === 'Edit').submenu, sent, win };
}

test('on a Mac the item keeps its key and hands the paste to the window, which pastes plain in the composer', () => {
  const { items, sent } = editMenu(false);
  const item = items.find((i: any) => i.label === 'Paste and Match Style');
  assert.equal(item.accelerator, 'Alt+Shift+Command+V');
  assert.equal(item.role, undefined, 'a role would paste as a large chip in the composer');
  item.click();
  assert.deepEqual(sent, [['app:command', 'paste-plain']]);
  // the plain Paste is untouched
  assert.equal(items.find((i: any) => i.role === 'paste').label, 'Paste');
});

test('Windows has no Paste and Match Style item: Chromium pastes plain on Ctrl+Shift+V itself', () => {
  const { items } = editMenu(true);
  assert.equal(
    items.some((i: any) => i.label === 'Paste and Match Style'),
    false,
  );
  assert.ok(items.some((i: any) => i.role === 'paste'));
});

test("the item acts on the page that has the focus: the app's own page gets the command, a browser page or a popup pastes itself", () => {
  let focus: any = null;
  const { items, sent, win } = editMenu(false, () => focus);
  const item = items.find((i: any) => i.label === 'Paste and Match Style');
  focus = win.webContents;
  item.click();
  assert.deepEqual(sent, [['app:command', 'paste-plain']]);
  const pasted: string[] = [];
  focus = { pasteAndMatchStyle: () => pasted.push('page') };
  item.click();
  assert.deepEqual(pasted, ['page']);
  assert.equal(sent.length, 1, 'the app window heard nothing');
});
