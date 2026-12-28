// A card that takes the message box's place while the person types: it takes the focus itself, not its Allow, and the rest of the sentence answers nothing.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, approvals, nativeRequest, resolved, trusted, window } from './support/native-control-ui/fixture.ts';
import { lookAtScreen } from './support/lookAtScreen.ts';

const command = (id = 'req-1') => ({
  id,
  method: 'item/commandExecution/requestApproval',
  threadId: 'chat',
  params: { itemId: 'i1', command: 'rm -rf build', cwd: '/project' },
});

let box: HTMLTextAreaElement;
beforeEach(() => {
  const wrap = document.createElement('div');
  wrap.dataset.composerChat = 'chat';
  box = document.createElement('textarea');
  wrap.append(box);
  document.body.append(wrap);
  box.focus();
});
afterEach(() => {
  box.remove();
  lookAtScreen();
});

/** Presses a key where the focus is, `at` ms on the page's clock. */
const key = (name: string, at = performance.now(), init: Record<string, unknown> = {}) =>
  act(async () => {
    const e = trusted(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }) as any);
    Object.defineProperty(e, 'timeStamp', { value: at });
    // a focused button is pressed by Space and Enter, as a browser does it
    const on = document.activeElement ?? document.body;
    if (on.dispatchEvent(e) && on.tagName === 'BUTTON' && (name === ' ' || name === 'Enter')) (on as HTMLElement).click();
  });
const type = async (text: string) => {
  for (const c of text) await key(c);
};
/** The card stands where the box was. */
const cardFor = (req: any) => {
  box.remove();
  return approvals(req);
};

for (const [what, req, allowed] of [
  ['a command', command(), { decision: 'accept' }],
  [
    'a legacy command',
    { ...command(), method: 'execCommandApproval', params: { command: ['rm'], cwd: '/project' } },
    { decision: 'approved' },
  ],
  ['an app to control', nativeRequest(), { action: 'accept', content: {}, _meta: { persist: 'session' } }],
] as const)
  test(`the end of a sentence does not allow ${what}; Enter does once the keys are quiet`, async () => {
    await type('then run it');
    const m = await cardFor(req);
    try {
      const card = m.host.querySelector('.approval-card') as HTMLElement;
      assert.equal(document.activeElement === card, true, 'the card itself has the focus');
      await type(' on 3 files 1 2');
      await key('Enter');
      await key('Enter', performance.now(), { metaKey: true });
      assert.deepEqual(resolved(), []);
      await key('Enter', performance.now() + 5000);
      assert.deepEqual(resolved(), [['req-1', allowed]]);
    } finally {
      await m.close();
    }
  });

test('words left in the box unsent: an Enter as the card comes is theirs', async () => {
  box.value = 'and the docs';
  const m = await cardFor(command());
  try {
    await key('Enter');
    assert.deepEqual(resolved(), []);
    await key('Enter', performance.now() + 2000);
    assert.deepEqual(resolved(), [['req-1', { decision: 'accept' }]]);
  } finally {
    await m.close();
  }
});

test('nothing was typed: Enter, the numbers and Esc answer at once', async () => {
  for (const [name, answer] of [
    ['Enter', { decision: 'accept' }],
    ['2', { decision: 'acceptForSession' }],
    ['Escape', { decision: 'decline' }],
  ] as const) {
    const m = await cardFor(command());
    try {
      await key(name);
      assert.deepEqual(resolved(), [['req-1', answer]]);
    } finally {
      await m.close();
    }
  }
});

test('a card beside a box in use (a sub-agent asking above it, a terminal) leaves it the focus', async () => {
  for (const req of [command(), nativeRequest()]) {
    const m = await approvals(req);
    try {
      assert.equal(document.activeElement === box, true);
      await key(' ');
      await key('Enter');
      assert.deepEqual(resolved(), []);
    } finally {
      await m.close();
    }
  }
});

test('a page in a frame or a machine’s screen being driven keeps the keys that go to it', async () => {
  for (const [tag, className] of [
    ['webview', ''],
    ['div', 'browser-view remote-view'],
  ]) {
    const inUse = document.createElement(tag);
    inUse.className = className;
    inUse.tabIndex = 0;
    inUse.dataset.takenOver = 'true';
    document.body.append(inUse);
    inUse.focus();
    const m = await cardFor(command());
    try {
      assert.equal(document.activeElement === inUse, true, tag);
    } finally {
      await m.close();
      inUse.remove();
    }
  }
});

test('a second card leaves the first one the keys: Enter allows the card that is being read', async () => {
  const first = await cardFor(command('first'));
  const second = await approvals(command('second') as any);
  try {
    assert.equal(document.activeElement === first.host.querySelector('.approval-card'), true);
    await key('Enter');
    assert.deepEqual(resolved(), [['first', { decision: 'accept' }]]);
  } finally {
    await second.close();
    await first.close();
  }
});

test('a screen reader hears what the card asks as it takes the focus', async () => {
  const m = await cardFor(command());
  try {
    const card = document.activeElement!;
    assert.match(document.getElementById(card.getAttribute('aria-describedby')!)!.textContent!, /run this command\?/);
  } finally {
    await m.close();
  }
});

test("an app's card takes a person's plain Enter alone, and none while a menu is open", async () => {
  const m = await cardFor(nativeRequest());
  const menu = document.createElement('div');
  menu.className = 'popover-layer';
  try {
    document.body.append(menu);
    await key('Enter');
    menu.remove();
    await key('F2');
    await key('Enter', performance.now(), { repeat: true });
    assert.deepEqual(resolved(), []);
    await key('Enter');
    assert.equal(resolved().length, 1);
  } finally {
    menu.remove();
    await m.close();
  }
});
