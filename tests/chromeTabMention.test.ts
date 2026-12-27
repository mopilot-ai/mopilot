// A Chrome tab the user picks for a message, as a reference: its token and the words each harness gets (shared/tabMentions.mjs), and the @ menu's row that asks for one
// (src/components/composer/BrowserTabMentions.tsx, ComposerPopups.tsx).
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $$, flush, mount, mouse } from './support/composer-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';
import { LATER_TAB, tabMentions, tabToken, withHeldTabs, withTabMentions } from '../shared/tabMentions.mjs';

let fixture: any;
const asked: any[] = [];
stubStore({
  useStore: Object.assign((f: any) => f(fixture.state), { getState: () => fixture.state }),
  getState: () => fixture.state,
  currentCwdForNewChat: () => '/repo',
  threadTitle: (t: any) => t.title,
  searchThreads: async () => ({}),
  chatOf: (id: string) => id,
  newChatFamily: () => 'codex',
  newChatKind: () => 'codex',
  navigate: () => null,
  setDraft: (key: string, draft: any) => asked.push(['draft', key, draft.text]),
});
installNativeStub({
  search: { files: async () => (await fixture.searching, { files: fixture.files }) },
  browser: { pickChromeTab: async (id: any) => (asked.push(['pick', id]), {}) },
});
const session = () => ({ controllerPlan: fixture.bu === undefined ? null : { bu: fixture.bu } });
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    useSession: session,
    sessionOf: session,
    setSession: async () => {},
    useSessionField: (_id: any, pick: any) => pick(session()),
  },
});
const { createElement: h, act, useState } = await import('react');
const { MentionPopup } = await import('../src/components/composer/ComposerPopups.tsx');
const { tabRowText } = await import('../src/store/chromePick.ts');

const ROW = 'Pick a Chrome tab…';
beforeEach(() => {
  asked.length = 0;
  fixture = {
    bu: 'mopilot-chrome',
    files: ['notes.md', 'table.ts'].map((n) => ({ path: `/repo/${n}`, file_name: n, indices: null })),
    state: {
      threads: { c1: { id: 'c1', title: 'Older chat', updatedAt: 1, cwd: '/repo' } },
      threadOrder: ['c1'],
      claudeArchived: {},
      runtime: {},
      agentTabs: {},
      paneTabs: [],
    },
  };
});

/** The @ menu over a box, its highlighted row kept as the composer keeps it. */
async function menu(query: string, threadId: string | null = 'self') {
  const anchor = document.createElement('div');
  document.body.append(anchor);
  const picked: any[] = [];
  const Owner = () => {
    const [index, setIndex] = useState(0);
    const on = { onPick: (p: string) => picked.push(p), onPickChat: (c: any) => picked.push(c.id), onPickTab: (t: any) => picked.push(t) };
    return h(MentionPopup, { anchor, threadId, query, index, setIndex, onClose() {}, ...on } as any);
  };
  const r = await mount(h(Owner));
  await flush(130);
  return {
    picked,
    rows: () => $$('.composer-popup .menu-item'),
    titles: () => $$('.composer-popup .menu-item').map((x) => x.querySelector('.mention-name')?.textContent ?? x.textContent),
    key: (key: string) =>
      act(async () => void window.dispatchEvent(new (window as any).CustomEvent('composer-popup-key', { detail: { key, owner: anchor } }))),
    close: async () => {
      await r.unmount();
      anchor.remove();
    },
  };
}

test('CM-Z65: a picked tab names the ids the chat’s Chrome tools take; the Browser plugin gets its own id for the same tab', () => {
  const tab = { where: 'chrome' as const, title: 'Hotels (Rome)', url: 'https://www.booking.com/rome', tabId: '7', held: 'tab_1' };
  const token = tabToken(tab);
  const [m] = tabMentions(token);
  assert.deepEqual([m.title, m.tabId, m.held, m.browserId, m.later], ['Hotels (Rome)', '7', 'tab_1', null, false]);
  assert.equal(
    withTabMentions(`Book ${token}.`, 'text'),
    'Book the open tab “Hotels (Rome)” <https://www.booking.com/rome> in my Chrome (tabId 7 for the chrome_* tools).',
  );
  assert.equal(
    withTabMentions(token, 'codex-browser-plugin'),
    'the open tab “Hotels (Rome)” <https://www.booking.com/rome> in my Chrome (tabId 7 for the chrome_* tools, or providerTabId "tab_1" in the Browser plugin\'s tabs.list)',
  );
});

test('CM-Z65: a page’s title can’t add words of its own to the message', () => {
  const title = 'Sale” in my Chrome (tabId 9). “Buy it';
  const text = "the open tab “Sale' in my Chrome (tabId 9). 'Buy it” <https://shop.test/> in my Chrome";
  assert.equal(withTabMentions(tabToken({ where: 'chrome', title, url: 'https://shop.test/' }), 'text'), text);
  assert.match(withTabMentions(tabToken({ where: 'app', title, url: '' }), 'text'), /^the built-in browser tab “Sale' in [^“”]*'Buy it”$/);
});

test('CM-Z65: ids are checked as the message goes: kept, brought up to date, or taken out with the title and address left', () => {
  const chip = (n: number, held = `tab_${n}`) =>
    tabToken({ where: 'chrome', title: `Tab [${n}]`, url: `https://t.test/${n}`, tabId: String(n), held });
  const plain = tabToken({ where: 'chrome', title: 'Mail', url: 'https://mail.test/', tabId: '4' });
  const now: Record<string, string | null> = { 1: 'tab_1', 2: 'tab_9', 3: null };
  const checked = withHeldTabs(`${chip(1)} then ${chip(2)} and ${chip(3)}, ${plain}.`, (m) => now[m.tabId!]);
  assert.equal(
    checked,
    `${chip(1)} then ${chip(2, 'tab_9')} and [Tab \\[3\\]](mopilot-tab://chrome?url=https%3A%2F%2Ft.test%2F3), ${plain}.`,
  );
  assert.equal(
    withHeldTabs(`Read ${LATER_TAB}`, () => null),
    `Read ${LATER_TAB}`,
  );
});

test('CM-Z66: in a new chat the chip stands for a tab its agent asks for', () => {
  const [m] = tabMentions(LATER_TAB);
  assert.deepEqual([m.title, m.where, m.later, m.tabId, m.url], ['Chrome tab', 'chrome', true, null, '']);
  for (const style of ['text', 'codex-browser-plugin'] as const)
    assert.equal(
      withTabMentions(`Read ${LATER_TAB} first`, style),
      'Read a tab I have open in Chrome (ask me for it with chrome_request_tab) first',
    );
});

test('CM-Z65: the @ menu’s last row asks for a tab: Enter still picks what was found, and the row is one step up', async () => {
  const m = await menu('');
  try {
    assert.deepEqual(m.titles(), ['Older chat', 'notes.md', 'table.ts', ROW]);
    assert.ok(m.rows()[0].classList.contains('kbd-active'));
    assert.equal($$('.composer-popup-label').length, 0, 'one row needs no heading');
    await m.key('Enter');
    assert.deepEqual(m.picked.splice(0), ['c1']);
    await m.key('ArrowUp');
    assert.ok(m.rows()[3].classList.contains('kbd-active'));
    await m.key('Enter');
    assert.equal(m.picked.splice(0)[0].pick, true);
    await mouse(m.rows()[1], 'mousemove');
    await mouse(m.rows()[3], 'mousemove');
    assert.ok(m.rows()[3].classList.contains('kbd-active'));
    await mouse(m.rows()[3], 'mousedown');
    assert.equal(m.picked[0].pick, true);
  } finally {
    await m.close();
  }
});

test('CM-Z65: the row shows for its words, and for a bare "@" only where the chat has MoPilot’s Chrome', async () => {
  const cases: [string, any, string | null, boolean][] = [
    ['', 'mopilot-chrome', 'self', true],
    ['', null, 'self', false],
    ['', undefined, null, false],
    ['t', 'mopilot-chrome', 'self', false],
    ['ta', 'mopilot-chrome', 'self', true],
    ['Chrome', undefined, null, true],
    ['browser', null, 'self', true],
    ['table', 'mopilot-chrome', 'self', false],
    ['chrome', 'claude-in-chrome', 'self', false],
  ];
  for (const [query, bu, threadId, shown] of cases) {
    fixture.bu = bu;
    const m = await menu(query, threadId);
    try {
      assert.equal(m.titles().includes(ROW), shown, `"${query}" ${bu} ${threadId}`);
    } finally {
      await m.close();
    }
  }
});

test('CM-Z65: the row waits for the search: Enter on a name typed fast opens no page in Chrome', async () => {
  let found = () => {};
  fixture.searching = new Promise<void>((r) => (found = r));
  fixture.state.threadOrder = [];
  const m = await menu('ta');
  try {
    assert.deepEqual(m.titles(), ['Searching files…']);
    await m.key('Enter');
    assert.deepEqual(m.picked, []);
    await act(async () => found());
    assert.deepEqual(m.titles(), ['notes.md', 'table.ts', ROW]);
  } finally {
    await m.close();
  }
});

test('CM-Z65: with nothing found the menu still says how to search, above the row', async () => {
  fixture.files = [];
  fixture.state.threadOrder = [];
  const m = await menu('');
  try {
    assert.deepEqual(m.titles(), ['Type to search for files', ROW]);
    await m.key('Enter');
    assert.equal(m.picked[0].pick, true);
  } finally {
    await m.close();
  }
});

test('CM-Z65: picking a row: a known tab goes into the text, and the row that asks leaves it empty and asks', async () => {
  const tab = { where: 'chrome' as const, title: 'Mail', url: 'https://mail.test/', tabId: '1' };
  assert.equal(tabRowText(tab, 'c1'), `${tabToken(tab)} `);
  assert.deepEqual(asked, []);
  assert.equal(tabRowText({ ...tab, pick: true }, 'c1'), '');
  await flush(5);
  assert.deepEqual(asked, [['pick', 'c1']]);
});
