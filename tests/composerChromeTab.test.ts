// "Chrome tab" in the composer's + menu (src/store/chromePick.ts, useChromePickOffer.ts, ChromePickStrip.tsx): the user picks a tab in Chrome and its chip joins what they are writing.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click } from './support/composer-kit.ts';
import { insertHTML } from './support/composer-dom.ts';
import { stubSlice } from './support/stubs.ts';
import { LATER_TAB, tabMentions, tabToken } from '../shared/tabMentions.mjs';

// before the kit, which stubs the rest of the slice
stubSlice('src/store/chats.ts', { newChatFamily: () => kit.store.get().newHarness, newChatKind: () => kit.store.get().newHarness });
const kit = await import('./support/composer-setup.ts');
const { all, events, last, mountComposer, reset, setSessionState, settle, store } = kit;
const { installNative } = await import('../src/lib/native.ts');
const { addChromeTab, useChromePick } = await import('../src/store/chromePick.ts');
const { CHIP_GONE_MS, tabChipsEdited } = await import('../src/lib/tabChips.ts');

/** main's side: what each pick answers, and the calls it got. */
let answers: any[] = [];
/** Whether the extension holds a tab for a chat not started yet. */
let atOnce = false;
const asked: any[] = [];
const picked = { id: 7, hostId: 'tab_1', title: 'Hotels [Rome]', site: 'booking.com', url: 'https://www.booking.com/rome?a=1' };
const chip = tabToken({ where: 'chrome', title: picked.title, url: picked.url, tabId: '7', held: 'tab_1' });
const browser = {
  pickChromeTab: async (id: any, kind?: any) => (asked.push(['pick', id, ...(kind ? [kind] : [])]), answers.shift()),
  cancelChromePick: async (id: any) => (asked.push(['cancel', id]), true),
  chromePickAtOnce: async () => atOnce,
  giveBackChromeTab: async (held: any) => (asked.push(['back', held]), true),
};
// the kit's bridge, with the calls of this feature
installNative({ ...installNative(null), browser } as any);

beforeEach(() => {
  reset();
  asked.length = 0;
  answers = [];
  atOnce = false;
  useChromePick.setState({ open: {}, atOnce: false });
});

const item = (title: string) => $$('.add-panel-item').find((x) => x.querySelector('.add-panel-title')!.textContent === title);
const desc = (title: string) => item(title)?.querySelector('.add-panel-desc')?.textContent;
const openMenu = () => click($('[aria-label="Add files and more"]'));
const strip = () => $$('.handoff-strip').find((x) => /Pick a tab in Chrome/.test(x.textContent!));
/** An answer main gives when the test says so. */
function held() {
  let give!: (v: any) => void;
  answers.push(new Promise((r) => (give = r)));
  return (v: any) => (give(v), settle());
}

test('CM-Z65: in a chat: the strip shows while the user picks, and the tab’s chip follows what is typed', async () => {
  const answer = held();
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('Book the second one from');
    await openMenu();
    assert.equal(desc('Chrome tab'), 'Share a tab you have open');
    await click(item('Chrome tab'));
    assert.ok(!$('.add-panel'), 'picking closes the panel');
    assert.ok(strip());
    // Chrome's page went behind another window: it comes forward, and the pick goes on
    answers.push({ open: true });
    await click([...strip()!.querySelectorAll('button')].find((b) => b.textContent === 'Open tab'));
    assert.ok(strip());
    assert.deepEqual(asked, [
      ['pick', 't1'],
      ['pick', 't1'],
    ]);
    await answer({ tab: picked });
    assert.ok(!strip());
    assert.equal(m.text, `Book the second one from ${chip} `);
    const [mention] = tabMentions(m.text);
    assert.deepEqual([mention.title, mention.tabId, mention.held], ['Hotels [Rome]', '7', 'tab_1']);
    assert.equal(($('.composer-tab-token') as any).title, `Hotels [Rome]\n${picked.url}`);
    assert.deepEqual(all('toast'), []);
  } finally {
    await m.unmount();
  }
});

test('CM-Z65: the user picks nothing, or calls it off: the message stays as it was', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('Book it');
    const declined = held();
    await openMenu();
    await click(item('Chrome tab'));
    await declined({});
    assert.ok(!strip());
    // called off here: the strip goes at once, though main still waits for Chrome to start
    const late = held();
    await openMenu();
    await click(item('Chrome tab'));
    await click(strip()!.querySelector('[aria-label="Cancel"]'));
    assert.ok(!strip());
    assert.deepEqual(asked.at(-1), ['cancel', 't1']);
    await late({});
    assert.equal(m.text, 'Book it');
    assert.deepEqual(all('toast'), []);
  } finally {
    await m.unmount();
  }
});

test('CM-Z65: the chip goes where the caret is, and typing goes on after it', async () => {
  // in the middle of a sentence, at a space that is there already, and with the caret gone to another field
  const cases: [string, number | null, string, string][] = [
    ['Compare with this', 8, `Compare ${chip} with this`, `Compare ${chip} `],
    ['Compare with this', 7, `Compare ${chip} with this`, `Compare ${chip} `],
    ['Compare', null, `Compare ${chip} `, `Compare ${chip} `],
  ];
  for (const [typed, caret, text, before] of cases) {
    const answer = held();
    const m = await mountComposer({ threadId: 't1' });
    try {
      await m.type(typed, caret ?? 0);
      await openMenu();
      await click(item('Chrome tab'));
      if (caret === null) window.getSelection()!.removeAllRanges();
      await answer({ tab: picked });
      assert.equal(m.text, text);
      assert.equal(m.editor().caret, before.length, typed);
    } finally {
      await m.unmount();
    }
  }
});

test('CM-Z65: called off and asked again at once: the first one’s end leaves the strip of the second', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    const first = held();
    await openMenu();
    await click(item('Chrome tab'));
    await click(strip()!.querySelector('[aria-label="Cancel"]'));
    const second = held();
    await openMenu();
    await click(item('Chrome tab'));
    await first({});
    assert.ok(strip());
    await second({ tab: picked });
    assert.ok(!strip());
    assert.equal(m.text, `${chip} `);
  } finally {
    await m.unmount();
  }
});

test('CM-Z66: a chat not started yet gets a chip its agent asks for once the message is sent', async () => {
  answers.push({ later: true });
  const m = await mountComposer({ threadId: null });
  try {
    await openMenu();
    assert.equal(desc('Chrome tab'), 'Pick a tab after you send');
    await click(item('Chrome tab'));
    await settle();
    assert.deepEqual(asked, [['pick', null, store.get().newHarness]], 'main judges by the harness it will run on');
    assert.equal(m.text, `${LATER_TAB} `);
    assert.equal(($('.composer-tab-token') as any).title, 'You pick it in Chrome after you send');
    assert.deepEqual(useChromePick.getState().open, {}, 'no page is open: nothing to wait for');
  } finally {
    await m.unmount();
  }
});

test('CM-Z65: the user left the chat meanwhile: the chip is in its draft when they come back', async () => {
  const answer = held();
  const m = await mountComposer({ threadId: 't1' });
  await m.type('Compare');
  await openMenu();
  await click(item('Chrome tab'));
  await m.unmount();
  store.set({ drafts: { t1: { text: 'Compare', attachments: [] } } });
  await answer({ tab: picked });
  assert.deepEqual(last('draft'), ['draft', 't1', { text: `Compare ${chip} `, attachments: [] }]);
  // and in a chat with no draft
  store.set({ drafts: {} });
  answers.push({ later: true });
  await addChromeTab(null);
  assert.deepEqual(last('draft'), ['draft', 'home', { text: `${LATER_TAB} `, attachments: [] }]);
});

test('CM-Z66: why no tab can be picked is said, with Browser settings where that fixes it', async () => {
  const lines: [string, string, boolean][] = [
    ['off', 'Chrome control is turned off.', true],
    ['none', "This chat can't use Chrome.", false],
    ['setup', "Set up MoPilot's Chrome extension to add a tab.", true],
    ['closed', "Chrome isn't connected. Open it, then try again.", false],
    ['update', "Update MoPilot's Chrome extension to add a tab.", true],
    ['other', 'This chat uses another Chrome connection.', false],
    ['first', 'Send your message first, then add the tab.', false],
    ['failed', "Couldn't ask Chrome for a tab. Try again.", false],
  ];
  for (const [why, text, settings] of lines) {
    answers.push({ why });
    await addChromeTab('t1');
    const [, said, kind, extra] = last('toast')!;
    assert.deepEqual([said, kind, extra?.action.label], [text, 'error', settings ? 'Browser settings' : undefined], why);
    if (!settings) continue;
    events.length = 0;
    extra.action.run();
    assert.deepEqual(last('navigate'), ['navigate', { name: 'settings', section: 'browser' }]);
  }
  answers.push(Promise.reject(new Error("Error invoking remote method 'browser:pickChromeTab': Error: gone")));
  await addChromeTab('t1');
  assert.match(last('toast')![1], /^Couldn't add a Chrome tab: .*gone$/);
  assert.deepEqual(useChromePick.getState().open, {});
});

test('CM-Z66: where a chat can’t take one: greyed with the connection it uses, or not offered', async () => {
  const cases: [string, any, string | null, string | undefined][] = [
    ['Claude in Chrome', { sessions: { t1: { controllerPlan: { bu: 'claude-in-chrome' } } } }, 't1', 'This chat uses Claude in Chrome'],
    ['the plugin', { sessions: { t1: { controllerPlan: { bu: 'codex-browser-plugin' } } } }, 't1', 'This chat uses the Browser plugin'],
    ['Your Chrome', { sessions: { t1: { controllerPlan: { bu: 'your-chrome' } } } }, 't1', 'This chat uses Your Chrome'],
    ['MoPilot’s own', { sessions: { t1: { controllerPlan: { bu: 'mopilot-chrome' } } } }, 't1', 'Share a tab you have open'],
    ['no Chrome tools now', { sessions: { t1: { controllerPlan: { bu: null } } } }, 't1', 'Share a tab you have open'],
    ['new, on Claude with its own', { newHarness: 'claude', prefs: { claudeInChrome: true } }, null, 'This chat uses Claude in Chrome'],
    ['new, on Codex', { newHarness: 'codex', prefs: { claudeInChrome: true } }, null, 'Pick a tab after you send'],
    ['new, on a machine', { newChatHost: { id: 'box', path: '/work' } }, null, undefined],
    ['new, in the cloud', { newChatCloudEnv: { id: 'e1', label: 'Env one' } }, null, undefined],
    ['MoMo’s', { momoChats: { t1: 'main' } }, 't1', undefined],
  ];
  for (const [what, { sessions, ...state }, threadId, says] of cases) {
    reset();
    store.set((s: any) => ({ ...state, prefs: { ...s.prefs, ...state.prefs } }));
    for (const [id, patch] of Object.entries(sessions ?? {})) setSessionState(id, patch);
    const m = await mountComposer({ threadId });
    try {
      await openMenu();
      assert.equal(desc('Chrome tab'), says, what);
      const off = !!says?.startsWith('This chat uses');
      if (says) assert.equal(item('Chrome tab')!.getAttribute('aria-disabled') === 'true', off, what);
    } finally {
      await m.unmount();
    }
  }
});

test('CM-Z67: a new chat’s tab is picked before its message is sent, where the extension holds one for it', async () => {
  atOnce = true;
  const answer = held();
  const m = await mountComposer({ threadId: null });
  try {
    await m.type('Book the second one from');
    await openMenu();
    await settle();
    assert.equal(desc('Chrome tab'), 'Share a tab you have open');
    await click(item('Chrome tab'));
    assert.ok(!strip(), 'an answer that comes at once shows no strip');
    await settle(50);
    assert.ok(strip());
    answers.push({ open: true });
    await click([...strip()!.querySelectorAll('button')].find((b) => b.textContent === 'Open tab'));
    await settle(50);
    assert.ok(strip(), 'the pick goes on');
    await answer({ tab: picked });
    assert.ok(!strip());
    assert.equal(m.text, `Book the second one from ${chip} `);
    // called off
    const late = held();
    await openMenu();
    await click(item('Chrome tab'));
    await settle(50);
    await click(strip()!.querySelector('[aria-label="Cancel"]'));
    assert.ok(!strip());
    assert.deepEqual(asked.at(-1), ['cancel', null]);
    await late({});
    assert.deepEqual(all('toast'), []);
  } finally {
    await m.unmount();
  }
});

test('CM-Z68: the × of a picked tab’s chip takes it out as if deleted, and leaves the rest of the message', async () => {
  const other = '[Mail](mopilot-tab://chrome?tabId=9&url=https%3A%2F%2Fmail.example%2F)';
  // where the chip is in the message, what is left of it, and what its × is called
  const cases = [
    [`Read ${chip} now`, 'Read now', 'Remove Hotels [Rome]'],
    [`Read ${chip}`, 'Read ', 'Remove Hotels [Rome]'],
    [`Read ${chip}, then ${other}`, `Read , then ${other}`, 'Remove Hotels [Rome]'],
    [`${LATER_TAB} is it`, 'is it', 'Remove Chrome tab'],
  ];
  for (const [text, left, label] of cases) {
    store.set({ drafts: { t1: { text, attachments: [] } } });
    const m = await mountComposer({ threadId: 't1' });
    (document as any).execCommand = (command: string, ui: boolean, html: string) =>
      command === 'delete' ? (window.getSelection()!.getRangeAt(0).deleteContents(), true) : insertHTML(command, ui, html);
    try {
      const signs = $$('.composer-tab-remove');
      assert.deepEqual(
        [signs.length, signs[0].getAttribute('aria-label'), signs[0].textContent],
        [1, label, ''],
        'only on a tab they picked',
      );
      // the caret stays where it is as the mouse goes down
      const down = new (window as any).MouseEvent('mousedown', { bubbles: true, cancelable: true });
      signs[0].dispatchEvent(down);
      assert.equal(down.defaultPrevented, true);
      await click(signs[0]);
      assert.equal(m.text, left);
    } finally {
      await m.unmount();
    }
  }
  // the next pick waits for no moment to pass: the tab goes back first, so the page can list it
  answers.push({});
  await addChromeTab('t1');
  assert.deepEqual(asked, [
    ['back', 'tab_1'],
    ['pick', 't1'],
  ]);
});

test('CM-Z68: a tab goes back a moment after its chip went, and not when the chip is there again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const second = tabToken({ where: 'chrome', title: 'Mail', url: 'https://mail.example/', tabId: '9', held: 'tab_2' });
  tabChipsEdited(`Read ${chip} and ${second}`, `Read ${second}`);
  t.mock.timers.tick(CHIP_GONE_MS - 1);
  // undo, or pasted into another message
  tabChipsEdited('', `Read ${chip}`);
  t.mock.timers.tick(CHIP_GONE_MS);
  assert.deepEqual(asked, []);
  tabChipsEdited(`Read ${chip} and ${second}`, 'Read');
  t.mock.timers.tick(CHIP_GONE_MS - 1);
  // more is typed: the wait goes on from when the chip went
  tabChipsEdited('Read', 'Read it');
  tabChipsEdited(chip, '');
  assert.deepEqual(asked, []);
  t.mock.timers.tick(1);
  assert.deepEqual(asked, [
    ['back', 'tab_1'],
    ['back', 'tab_2'],
  ]);
  // copied into two messages, gone from both, and back in one
  asked.length = 0;
  tabChipsEdited(chip, '');
  t.mock.timers.tick(1000);
  tabChipsEdited(chip, '');
  tabChipsEdited('', chip);
  t.mock.timers.tick(2 * CHIP_GONE_MS);
  assert.deepEqual(asked, []);
});
