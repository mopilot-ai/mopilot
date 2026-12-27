// "Hide private details": the switch's components, the copy button's second click, the palette's row, and what main masks outside the page.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { window } from './support/dom.ts';
import { native } from './support/thread-kit.ts';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

const require = createRequire(import.meta.url);
const highlights = new Map<string, Set<unknown>>();
const define = (name: string, value: unknown) => Object.defineProperty(window, name, { configurable: true, value });
define('Highlight', class extends Set {});
define('StaticRange', class {});
define('CSS', { highlights, supports: () => false, escape: (s: string) => s });
define('requestIdleCallback', () => 1);
define('cancelIdleCallback', () => {});
const mopilot = { user: null };
mock.module(new URL('../src/lib/mopilot.ts', import.meta.url).href, {
  namedExports: { useMoPilot: () => mopilot, getMoPilot: () => mopilot },
});

/** The names each window gave main. */
const given: string[][] = [];
native.prefs.privateNames = async (names: string[]) => void given.push(names);
const { useStore } = await import('../src/store/core.ts');
const { PrivacyMask } = await import('../src/components/PrivacyMask.tsx');
const { PrivateMark } = await import('../src/components/titleBar/PrivateMark.tsx');
const { CopyFace, useHiddenCopy, HIDDEN_COPY_MS, HIDDEN_COPY_GAP_MS, HIDDEN_COPY_STATUS } = await import('../src/session/hiddenCopy.tsx');
const { paletteActions } = await import('../src/session/actionCatalog.ts');

const mounted: { unmount(): void }[] = [];
async function render(el: ReturnType<typeof h>) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => root.render(el));
  return { host, unmount: () => act(async () => root.unmount()) };
}
after(() => mounted.forEach((r) => r.unmount()));
const setOn = (on: boolean) => act(async () => useStore.setState({ prefs: { ...useStore.getState().prefs, hidePrivateDetails: on } }));
const isOn = () => useStore.getState().prefs.hidePrivateDetails;

test('nothing runs while off; on, the page is read and the title bar mark turns it off', async () => {
  const r = await render(h('div', null, h(PrivacyMask), h(PrivateMark)));
  assert.equal(highlights.size, 0);
  assert.equal(r.host.querySelector('button'), null);
  await setOn(true);
  assert.equal(highlights.has('mp-private'), true);
  await act(async () => (r.host.querySelector('button[aria-label="Show private details"]') as HTMLButtonElement).click());
  assert.equal(isOn(), false);
  assert.equal(highlights.size, 0);
});

test('a copy of hidden text takes a second click, and the button gives up asking after a while', async (t) => {
  let hook!: ReturnType<typeof useHiddenCopy>;
  const Probe = () => {
    hook = useHiddenCopy();
    return h(CopyFace, { asking: hook.armed !== null, children: 'Copy' });
  };
  const r = await render(h(Probe));
  const pass = async (text: string, key?: string) => {
    let ok = false;
    await act(async () => void (ok = hook.pass(text, key)));
    return ok;
  };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const later = () => t.mock.timers.tick(HIDDEN_COPY_GAP_MS);
  assert.equal(await pass('a@b.io'), true, 'off: one click');
  await setOn(true);
  assert.equal(await pass('plain'), true);
  assert.equal(await pass('a@b.io'), false);
  assert.equal(r.host.textContent, 'Copy with hidden details');
  // a double-click, and a second of a held key, are the same gesture however long they go on
  for (let i = 0; i < 40; i++) {
    t.mock.timers.tick(30);
    assert.equal(await pass('a@b.io'), false);
  }
  later();
  assert.equal(await pass('a@b.io'), true);
  assert.equal(r.host.textContent, 'Copy');
  assert.equal(await pass('c@d.io', 'k'), false);
  await act(async () => t.mock.timers.tick(HIDDEN_COPY_MS));
  assert.equal(r.host.textContent, 'Copy');
  assert.equal(await pass('c@d.io', 'k'), false, 'asks again');
  await r.unmount();
  await setOn(false);
});

test('the palette names what its row will do and does it', async () => {
  const row = () =>
    paletteActions({ chatId: null, pinned: false, folder: '', compactBlocked: null }).find((a) => a.id === 'private-details')!;
  assert.equal(row().title, 'Hide private details');
  await act(async () => void row().run());
  assert.equal(isOn(), true);
  assert.equal(row().title, 'Show private details');
  await act(async () => void row().run());
  assert.equal(isOn(), false);
});

test('main masks notifications and the menu-bar list, and the View menu shows the check', () => {
  const hidden = require('../electron/platform/hidePrivate.cjs');
  const { registerNotify } = require('../electron/platform/notify.cjs');
  const made: any[] = [];
  class Notification extends EventEmitter {
    static isSupported = () => true;
    constructor(opts: any) {
      super();
      made.push(opts);
    }
    show() {}
    close() {}
  }
  const handlers = new Map<string, any>();
  const notifier = registerNotify({ handle: (c: string, f: any) => handlers.set(c, f) }, { Notification, getMode: () => 'always' });
  hidden.setHidden(true);
  handlers.get('app:notify')({}, 'turn', 'c1', { title: 'ann@b.io', body: 'at 10.1.2.3' });
  notifier.notice({ title: 'ann@b.io', body: 'ok' });
  assert.deepEqual(
    made.map((n) => [n.title, n.body]),
    [
      ['\u2022\u2022\u2022\u2022\u2022\u2022', 'at \u2022\u2022\u2022\u2022\u2022\u2022'],
      ['\u2022\u2022\u2022\u2022\u2022\u2022', 'ok'],
    ],
  );

  const sent: unknown[][] = [];
  const win = { webContents: { send: (...args: unknown[]) => sent.push(args) }, isDestroyed: () => false };
  let template: any[] = [];
  const { createMenus } = require('../electron/app/menu.cjs');
  createMenus({
    Menu: { buildFromTemplate: (items: any[]) => items, setApplicationMenu: (items: any[]) => void (template = items) },
    Tray: class {},
    nativeImage: {},
    globalShortcut: {},
    shell: {},
    BrowserWindow: { getFocusedWindow: () => win },
    APP_NAME: 'MoPilot',
    isDev: false,
    isWin: false,
    win: { windows: new Set([win]), mainWindow: () => win, commandMainWindow: async (...a: unknown[]) => sent.push(a) },
    live: {},
    notice: () => {},
  }).buildMenu();
  const item = template.flatMap((m) => m.submenu ?? []).find((i: any) => i.label === 'Hide Private Details');
  assert.equal(item.checked, true);
  item.click();
  assert.equal(JSON.stringify(sent).includes('toggle-private-details'), true);
  hidden.setHidden(false);
  assert.equal(hidden.masked('ann@b.io'), 'ann@b.io');
});

test('a saved change reaches main, and the menu is rebuilt for it once', () => {
  const { register } = require('../electron/app/ipc/chats.cjs');
  const { isHidden } = require('../electron/platform/hidePrivate.cjs');
  let menus = 0;
  let onPrefs!: (p: unknown) => void;
  const deps = (saved: unknown) => ({
    readState: () => saved,
    registerChats: (_: unknown, o: any) => ((onPrefs = o.onPrefs), { patchPrefs: () => true }),
    STATE_FILE: () => '/nonexistent/ui-state.json',
    broadcastExcept: () => {},
    buildMenu: () => menus++,
    broadcastAll: () => {},
    zoom: { set: () => false },
    live: { chats: { records: new Map() }, menuKeybindings: {} },
  });
  register({ handle: () => {} }, deps({ prefs: { hidePrivateDetails: true } }));
  assert.equal(isHidden(), true, 'as saved, at launch');
  onPrefs({ hidePrivateDetails: true });
  assert.equal(menus, 0);
  onPrefs({ hidePrivateDetails: false });
  assert.equal(menus, 1);
  assert.equal(isHidden(), false);
  register({ handle: () => {} }, deps(null));
  assert.equal(isHidden(), false);
});

test('the Settings switch turns it on and off', async () => {
  const { Appearance } = await import('../src/components/pages/settings/Appearance.tsx');
  const r = await render(h(Appearance));
  const row = [...r.host.querySelectorAll('.settings-row')].find((x) => x.textContent!.includes('Hide private details'))!;
  await act(async () => (row.querySelector('button') as HTMLButtonElement).click());
  assert.equal(isOn(), true);
  await r.unmount();
  await setOn(false);
});

test("a command's copy button asks before copying a hidden value", async () => {
  const { ShellBox } = await import('../src/components/thread/items/output.tsx');
  const r = await render(h(ShellBox, { cmd: 'mail a@b.io' }));
  await setOn(true);
  const button = r.host.querySelector('button.shell-copy') as HTMLButtonElement;
  await act(async () => button.click());
  assert.equal(button.textContent, 'Copy with hidden details');
  await setOn(false);
  // the bridge's types are all this module holds
  await import('../src/lib/native/prefs.ts');
  const written: string[] = [];
  native.clipboard = { write: async (text: string) => void written.push(text) };
  await act(async () => button.click());
  assert.deepEqual(written, ['mail a@b.io']);
  await r.unmount();
});

test("a message's copy button copies a hidden value only on the second click", async () => {
  const { useCopyConfirm } = await import('../src/session/copyConfirm.ts');
  let hook!: ReturnType<typeof useCopyConfirm>;
  const r = await render(h(() => ((hook = useCopyConfirm()), null)));
  await setOn(true);
  await act(async () => hook.copy('mail a@b.io'));
  assert.equal(hook.armed, 'mail a@b.io');
  assert.equal(hook.copied, null);
  await setOn(false);
  await r.unmount();
});

test('the asking is announced, and a held Enter cannot answer it', async (t) => {
  await setOn(true);
  let hook!: ReturnType<typeof useHiddenCopy>;
  const r = await render(
    h(
      'div',
      null,
      h(PrivacyMask),
      h(() => ((hook = useHiddenCopy()), null)),
    ),
  );
  const status = document.getElementById(HIDDEN_COPY_STATUS)!;
  assert.equal(status.getAttribute('role'), 'status');
  const key = (init: KeyboardEventInit) => {
    const e = new (window as any).KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(key({ key: 'Enter', repeat: true }), false, 'nothing asks yet');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await act(async () => void hook.pass('a@b.io'));
  assert.equal(status.textContent, 'Copy with hidden details');
  assert.equal(key({ key: 'Enter', repeat: true }), true);
  assert.equal(key({ key: 'Enter' }), false, 'a new press');
  assert.equal(key({ key: 'a', repeat: true }), false);
  await act(async () => t.mock.timers.tick(HIDDEN_COPY_MS));
  assert.equal(status.textContent, '');
  assert.equal(key({ key: 'Enter', repeat: true }), false);
  await r.unmount();
  await setOn(false);
});

test('the second click of a slow double-click is not an answer, a new click is', async (t) => {
  await setOn(true);
  const answers: boolean[] = [];
  const r = await render(
    h(() => {
      const hidden = useHiddenCopy();
      return h('button', { onClick: () => void answers.push(hidden.pass('a@b.io')) });
    }),
  );
  const button = r.host.querySelector('button')!;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  // `detail` is what the system counts: 1 for a new click, 2 for the second of a double-click
  const click = async (detail: number) => {
    await act(async () => void button.dispatchEvent(new (window as any).MouseEvent('click', { bubbles: true, detail })));
    t.mock.timers.tick(HIDDEN_COPY_GAP_MS);
  };
  await click(1);
  await click(2);
  await click(1);
  assert.deepEqual(answers, [false, false, true]);
  await r.unmount();
  await setOn(false);
});

test('the reply’s copy button is named for what its next press does', async () => {
  const { MessageActions } = await import('../src/components/thread/view/MessageActions.tsx');
  await setOn(true);
  const r = await render(h(MessageActions, { text: 'mail a@b.io', copyOnly: true } as any));
  const button = r.host.querySelector('button[aria-label="Copy"]') as HTMLButtonElement;
  await act(async () => button.click());
  assert.equal(button.getAttribute('aria-label'), 'Copy with hidden details');
  await r.unmount();
  await setOn(false);
});

test('a window gives main the account names, and main hides them in notifications and the menu-bar list', async () => {
  const hidden = require('../electron/platform/hidePrivate.cjs');
  const { register } = require('../electron/app/ipc/chats.cjs');
  const handlers = new Map<string, any>();
  let menus = 0;
  register(
    { handle: (c: string, f: any) => handlers.set(c, f) },
    {
      readState: () => null,
      registerChats: () => ({ patchPrefs: () => true }),
      STATE_FILE: () => '/nonexistent/ui-state.json',
      broadcastExcept: () => {},
      buildMenu: () => menus++,
      broadcastAll: () => {},
      zoom: { set: () => false },
      live: { chats: { records: new Map() }, menuKeybindings: {} },
    },
  );
  const chinese = '\u674e\u56db';
  useStore.setState({ systemUsername: chinese });
  await setOn(true);
  const r = await render(h(PrivacyMask));
  assert.deepEqual(given.at(-1), [chinese]);
  let hook!: ReturnType<typeof useHiddenCopy>;
  const probe = await render(h(() => ((hook = useHiddenCopy()), null)));
  await act(async () => assert.equal(hook.pass(`hi ${chinese}`), false, 'a copy that names them is asked about'));
  await probe.unmount();
  const tell = handlers.get('prefs:privateNames');
  tell({}, [chinese, 7, 'Lin Zhou']);
  assert.equal(menus, 0, 'hidden is off in main: nothing to write again');
  hidden.setHidden(true);
  assert.equal(hidden.masked(`Lin Zhou: ${chinese}`), '\u2022\u2022\u2022\u2022\u2022\u2022: \u2022\u2022\u2022\u2022\u2022\u2022');
  tell({}, ['Lin Zhou']);
  assert.equal(menus, 1);
  tell({}, ['Lin Zhou']);
  assert.equal(menus, 1, 'the same names');
  tell({}, null);
  assert.equal(menus, 2);
  assert.equal(hidden.masked('Lin Zhou'), 'Lin Zhou');
  hidden.setHidden(false);
  await r.unmount();
  await setOn(false);
  useStore.setState({ systemUsername: '' });
});

test('a window that cannot reach main still hides its own page', async () => {
  const privateNames = native.prefs.privateNames;
  native.prefs.privateNames = async () => Promise.reject(new Error('gone'));
  await setOn(true);
  const r = await render(h(PrivacyMask));
  assert.equal(highlights.has('mp-private'), true);
  await r.unmount();
  await setOn(false);
  native.prefs.privateNames = privateNames;
});

test('the menu-bar icon’s tooltip names a chat with its private parts hidden', () => {
  const hidden = require('../electron/platform/hidePrivate.cjs');
  const { createMenus } = require('../electron/app/menu.cjs');
  let tooltip = '';
  class Tray {
    setToolTip(t: string) {
      tooltip = t;
    }
    setContextMenu() {}
    on() {}
    destroy() {}
  }
  hidden.setHidden(true);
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
    live: { codex: { chatName: () => 'mail ann@example.com' } },
    win: { windows: new Set(), mainWindow: () => null },
    notice: () => {},
  });
  menus.setControlling('c1');
  assert.equal(tooltip, 'Using your computer \u00b7 mail \u2022\u2022\u2022\u2022\u2022\u2022');
  menus.setControlling(null);
  hidden.setHidden(false);
});
