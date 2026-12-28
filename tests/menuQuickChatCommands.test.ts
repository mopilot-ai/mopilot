// The application menu reaches a window the person can see: Quick Chat answers no commands, and a minimized or hidden window is brought up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const PORT = require.resolve('../electron/platform/ports/electronApi.cjs');
const MENU = require.resolve('../electron/app/menu.cjs');

type State = { focused?: 'app' | 'mini' | null; visible?: boolean; minimized?: boolean; noWindow?: boolean; second?: boolean };

function menu(state: State) {
  const calls: unknown[][] = [];
  const window_ = (name: string) => ({
    webContents: {
      send: (_c: string, ...args: unknown[]) => calls.push([name, ...args]),
      pasteAndMatchStyle: () => calls.push([name, 'paste']),
    },
    isVisible: () => state.visible !== false,
    isMinimized: () => !!state.minimized,
    hide: () => calls.push([name, 'hide']),
    focus: () => calls.push([name, 'focus']),
  });
  const app = window_('app');
  const mini = window_('mini');
  const second = { ...window_('second'), isVisible: () => true, isMinimized: () => false };
  let template: any[] = [];
  const saved = [PORT, MENU].map((p) => require.cache[p]);
  const focused = () => (state.focused === 'app' ? app : state.focused === 'mini' ? mini : null);
  require.cache[PORT] = {
    id: PORT,
    filename: PORT,
    loaded: true,
    exports: { api: { webContents: { getFocusedWebContents: () => focused()?.webContents ?? null } } },
  } as any;
  delete require.cache[MENU];
  const { createMenus } = require('../electron/app/menu.cjs');
  const menus = createMenus({
    Menu: { buildFromTemplate: (t: any[]) => t, setApplicationMenu: (t: any[]) => void (template = t) },
    Tray: class {},
    nativeImage: {},
    globalShortcut: {},
    shell: { openExternal: () => undefined },
    BrowserWindow: { getFocusedWindow: focused },
    APP_NAME: 'MoPilot',
    isDev: false,
    isWin: false,
    win: {
      windows: new Set([...(state.noWindow ? [] : [app]), mini, ...(state.second ? [second] : [])]),
      mainWindow: () => (state.noWindow ? null : app),
      mini,
      createWindow() {},
      showMainWindow: async () => {},
      commandMainWindow: async (...args: unknown[]) => void calls.push(['raise', ...args]),
      toggleMini: () => calls.push(['toggleMini']),
    },
    live: {},
    notice: () => {},
  });
  menus.buildMenu();
  [PORT, MENU].forEach((p, i) => (saved[i] ? (require.cache[p] = saved[i]) : delete require.cache[p]));
  const click = (label: string) => {
    calls.length = 0;
    for (const top of template) {
      const item = top.submenu.find((i: any) => i.label === label);
      if (item) return item.click({}, null, {}), calls;
    }
    throw new Error(`no menu item ${label}`);
  };
  return { click };
}

test('with Quick Chat in front, Settings and New Chat open in the app window, which is brought up', () => {
  const { click } = menu({ focused: 'mini' });
  const [how, cmd, action] = click('Settings…')[0] as string[];
  assert.deepEqual([how, cmd, action], ['app', 'focus', undefined]);
  assert.deepEqual(click('Settings…')[1], ['app', 'settings', 'reveal']);
  assert.equal(click('New Chat')[1][0], 'app');
  assert.deepEqual(click('About MoPilot'), [
    ['app', 'focus'],
    ['app', 'about'],
  ]);
});

test('with Quick Chat in front, Close hides it, Quick Chat toggles it, and Paste and Match Style pastes in it', () => {
  const { click } = menu({ focused: 'mini' });
  assert.deepEqual(click('Close Tab or Window'), [['mini', 'hide']]);
  assert.deepEqual(click('Quick Chat'), [['toggleMini']]);
  assert.deepEqual(click('Paste and Match Style'), [['mini', 'paste']]);
});

test('Log Out… goes to the window as a page to open: signing out itself is asked for there', () => {
  const sent = menu({}).click('Log Out…');
  assert.deepEqual(sent.at(-1)?.slice(-1), ['logout']);
});

test('zoom changes every window, so it brings none up', () => {
  const { click } = menu({ focused: 'mini' });
  assert.equal(click('Zoom In')[0][0], 'app');
});

test('Quick Chat from a minimized window toggles it without bringing the app up', () => {
  assert.deepEqual(menu({ focused: null, minimized: true }).click('Quick Chat'), [['toggleMini']]);
  assert.equal(menu({ focused: null, minimized: true }).click('Clear All Unreads')[0][0], 'app');
});

test('the focused app window takes its commands', () => {
  const { click } = menu({ focused: 'app' });
  assert.equal(click('Settings…')[0][0], 'app');
});

test('a minimized or hidden window is brought up for a command, not changed unseen', () => {
  for (const state of [
    { focused: null, minimized: true },
    { focused: null, visible: false },
  ])
    assert.equal(menu(state).click('New Chat')[0][0], 'raise');
  assert.equal(menu({ focused: null }).click('New Chat')[0][0], 'app');
});

test('with no window to see, Close does nothing instead of opening one', () => {
  for (const state of [
    { focused: null, noWindow: true },
    { focused: null, minimized: true },
  ])
    assert.deepEqual(menu(state).click('Close Tab or Window'), []);
});

test('a window brought up for Settings or the terminal is told to show them, never to close them', () => {
  const { click } = menu({ focused: null, minimized: true });
  assert.deepEqual(click('Settings…'), [['raise', 'settings', 'reveal']]);
  assert.deepEqual(click('Toggle Terminal'), [['raise', 'open-terminal', 'reveal']]);
});

test('a window in sight takes the command before a minimized first one', () => {
  const { click } = menu({ focused: 'mini', minimized: true, second: true });
  assert.deepEqual(click('About MoPilot'), [
    ['second', 'focus'],
    ['second', 'about'],
  ]);
});
