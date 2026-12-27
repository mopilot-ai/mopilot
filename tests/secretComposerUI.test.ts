// The composer keeps a pasted key out of the draft and the recall, sends only its name and file, and the two other
// surfaces of a secret: the request_secret card and Settings' list.
import { test, mock } from 'node:test';
import { realPaths } from './support/composer-goal-modules.ts';
import assert from 'node:assert/strict';
import { importsToStubWithChatVisibility as importsToStub } from './support/source-modules.ts';
import { window } from './support/dom.ts';
import { f } from './support/composer-goal-fakes.ts';

(globalThis as any).requestAnimationFrame = (fn: FrameRequestCallback) => {
  fn(0);
  return 1;
};
(globalThis as any).cancelAnimationFrame = () => {};
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');

const KEY = 'sk-proj-Ab3dE9fGh1JkLm2NoPq4RsTu';
const real = [
  ...realPaths,
  'src/components/thread/approvals/SecretCard.tsx',
  'src/components/pages/settings/SavedSecrets.tsx',
  'src/components/ui/SecretField.tsx',
  'shared/pastedText.mjs',
  'shared/hiddenCharacters.mjs',
];
const files = real.map((p) => new URL('../' + p, import.meta.url));
const saved: any[] = [];
const answered: any[] = [];
let failing: Error | null = null;
/** whether main still has the secret or the card an answer is for */
let taken = true;
let rows: any[] = [];
/** what happens while main is saving */
let during: (() => Promise<unknown>) | null = null;
const removed: string[] = [];
// objects are read through at call time, so a stubbed object is the fixture's own
Object.assign(f.native, {
  secrets: {
    save: async (chatId: string, list: any[]) => {
      if (failing) throw failing;
      await during?.();
      saved.push([chatId, list]);
      return list.map((s, i) => ({ id: `${i}`, name: s.name, path: `/private/${s.name}` }));
    },
    answer: async (...a: any[]) => {
      answered.push(a);
      if (failing) throw failing;
      return taken;
    },
    list: async () => rows,
    remove: async (id: string) => {
      removed.push(id);
      rows = [];
    },
  },
});
const recalled: any[] = [];
const typed: string[] = [];
const toasts: string[] = [];
Object.assign(f, {
  useAttachmentTarget: (id: string) => f.target(id),
  target: f.useAttachmentTarget,
  sendMessage: (...a: any[]) => f.send(...a),
  send: f.sendMessage,
  recordPrompt: (_id: string, text: string) => recalled.push(text),
  insertComposerText: (_box: unknown, text: string) => typed.push(text),
  isEnter: (e: any) => e.key === 'Enter',
  errorText: (e: any) => e.message,
  ignoring: () => () => {},
  toastFailure: (why: string) => () => toasts.push(why),
  prepareAudioSubmission: () => f.audio(),
  relativeTime: () => 'now',
  threadTitle: (t: { name: string }) => t.name,
  useSourceLabel: () => 'Claude',
  humanClick: (fn: () => void) => fn,
  Modal: ({ children }: any) => createElement('div', { className: 'dialog' }, children),
  Group: ({ children }: any) => createElement('div', null, children),
  Row: ({ title, desc, children }: any) => createElement('div', { className: 'row' }, title, ' ', desc, children),
});
f.useComposerDrop = () => ({ dragOver: false, drop: {} });
f.useMomoChat = () => f.momo === true;
// the fixture is filled first: the mocks hand out its values as they stand
for (const [file, names] of importsToStub(files))
  mock.module(file, { namedExports: Object.fromEntries([...names].map((name) => [name, f[name] ?? (() => null)])) });
const { Composer } = await import('../src/components/composer/Composer.tsx');
const { SecretCard } = await import('../src/components/thread/approvals/SecretCard.tsx');
const { SavedSecrets } = await import('../src/components/pages/settings/SavedSecrets.tsx');
const { useSecretChips, chipsOf, addChip } = await import('../src/store/secretChips.ts');

async function render(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await act(async () => root.render(element));
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const click = async (el: HTMLElement | string) => {
    const node = typeof el === 'string' ? $(el) : el;
    assert.ok(node, String(el));
    await act(async () => {
      node.click();
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const type = async (selector: string, value: string) => {
    const el = $<HTMLInputElement>(selector);
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
    });
  };
  const enter = async (selector: string, key = 'Enter') =>
    act(async () => void $(selector).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }) as any));
  const close = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return { host, $, click, button, type, enter, close };
}

function reset() {
  f.state = {
    drafts: {},
    chatConfig: {},
    runtime: {},
    prefs: { permission: 'default' },
    threads: { main: {} },
    threadOrder: [],
    claudeArchived: {},
    segments: {},
    conn: 'idle',
  };
  f.session = { queue: [], tasks: [], queued: [], plan: false, acp: {}, runningElsewhere: false };
  f.harness = 'claude';
  f.basic = null;
  f.sent = [];
  f.cap = { state: 'absent' };
  useSecretChips.setState({ chips: {}, adding: null });
  failing = null;
}

const composer = () => createElement(Composer, { threadId: 'main', variant: 'thread' });
const paste = async (el: HTMLElement, text: string) => {
  const event = new window.Event('paste', { bubbles: true, cancelable: true }) as any;
  event.clipboardData = { files: [], getData: () => text };
  await act(async () => void el.dispatchEvent(event));
  return event.defaultPrevented as boolean;
};

test('a pasted key is a chip, never in the draft or the recall, and is sent as a name and a file', async () => {
  reset();
  const m = await render(composer());
  assert.equal(await paste(m.$('textarea'), 'ordinary words'), false);
  assert.equal(await paste(m.$('textarea'), KEY), true);
  assert.equal(await paste(m.$('textarea'), KEY), true);
  const names = () => [...m.host.querySelectorAll<HTMLInputElement>('.secret-chip-name')].map((i) => i.value);
  assert.deepEqual(names(), ['OPENAI_API_KEY', 'OPENAI_API_KEY_2']);
  assert.ok(!m.host.innerHTML.includes(KEY));
  await m.click('[aria-label="Remove OPENAI_API_KEY_2"]');
  await m.type('.secret-chip-name', '');
  await m.click('[aria-label="Send"]');
  assert.deepEqual(saved, []);
  await m.type('.secret-chip-name', 'MY KEY');
  await m.type('textarea', 'deploy it');
  await act(async () => new Promise((r) => setTimeout(r, 250)));
  assert.ok(!JSON.stringify(f.state.drafts).includes(KEY), 'the draft on disk');
  failing = new Error('no keychain');
  await m.click('[aria-label="Send"]');
  assert.deepEqual(f.sent, []);
  assert.equal(chipsOf('main').length, 1);
  failing = null;
  await m.click('[aria-label="Send"]');
  assert.deepEqual(saved, [['main', [{ name: 'MY_KEY', value: KEY }]]]);
  assert.ok(f.sent[0][1].startsWith('deploy it\n\nSaved secret MY_KEY is in the file "/private/MY_KEY"'));
  assert.ok(!JSON.stringify([f.sent, recalled]).includes(KEY), 'what is sent and recalled');
  assert.deepEqual(recalled, ['deploy it']);
  assert.equal(chipsOf('main').length, 0);

  // a secret alone sends, and comes back when the message doesn't go out
  await paste(m.$('textarea'), KEY);
  const send = f.send;
  f.send = async () => false;
  await m.click('[aria-label="Send"]');
  assert.equal(chipsOf('main').length, 1);
  f.send = async () => {
    throw new Error('offline');
  };
  await m.click('[aria-label="Send"]');
  assert.equal(chipsOf('main').length, 1);
  f.send = send;
  await m.click('[aria-label="Send"]');
  assert.ok(f.sent.at(-1)[1].startsWith('Saved secret OPENAI_API_KEY'));

  // a second Enter while main is still saving sends once; words typed meanwhile call the send off, chip and all
  await paste(m.$('textarea'), KEY);
  await paste(m.$('textarea'), KEY);
  await m.type('.secret-chip-name', 'ONE');
  const before = f.sent.length;
  let release = () => {};
  during = () => new Promise<void>((r) => (release = r));
  await m.type('textarea', 'go');
  await m.click('[aria-label="Send"]');
  await m.click('[aria-label="Send"]');
  await m.type('textarea', 'go on');
  await act(async () => release());
  during = null;
  assert.equal(f.sent.length, before);
  assert.equal(chipsOf('main').length, 2);
  await m.click('[aria-label="Remove ONE"]');
  await m.click('[aria-label^="Remove "]');
  await m.type('textarea', '');
  await paste(m.$('textarea'), KEY);
  await m.click(m.button('Keep as text'));
  assert.deepEqual(typed, [KEY]);
  assert.equal(chipsOf('main').length, 0);
  await m.close();
});

test('on a chat of another machine the paste stays text and no secret is offered', async () => {
  reset();
  const local = f.target;
  f.target = () => ({ why: 'a machine', read: () => ({ key: 'm', blocked: true }) });
  const m = await render(composer());
  await paste(m.$('textarea'), KEY);
  assert.equal(chipsOf('main').length, 0);
  await m.click('[aria-label="Add files and more"]');
  assert.ok(!m.host.textContent!.includes('Add a secret'));
  await act(async () => addChip('main', 'T', KEY));
  await m.type('textarea', 'go');
  await m.click('[aria-label="Send"]');
  assert.deepEqual(f.sent, [], 'a chip left from before is not sent to the machine');
  assert.equal(chipsOf('main').length, 1);
  f.target = local;
  await m.close();
});

test('a MoMo chat, whose agent reads no files, takes a pasted key as text and offers no secret', async () => {
  reset();
  f.momo = true;
  const m = await render(composer());
  await paste(m.$('textarea'), KEY);
  assert.equal(chipsOf('main').length, 0);
  await m.click('[aria-label="Add files and more"]');
  assert.ok(!m.host.textContent!.includes('Add a secret'));
  f.momo = false;
  await m.close();
});

test('Add a secret takes a name and a masked value', async () => {
  reset();
  const m = await render(composer());
  await m.click('[aria-label="Add files and more"]');
  const row = [...m.host.querySelectorAll<HTMLElement>('.add-panel-item')].find((e) => e.textContent!.includes('Add a secret'))!;
  await m.click(row);
  assert.equal(m.$<HTMLInputElement>('[aria-label="Secret"]').type, 'password');
  await m.enter('[aria-label="Secret"]');
  assert.ok(m.button('Add').hasAttribute('disabled'));
  await m.type('[aria-label="Name"]', 'db pass');
  await m.type('[aria-label="Secret"]', 'hunter2!');
  await m.enter('[aria-label="Name"]', 'a');
  await m.enter('[aria-label="Name"]');
  assert.deepEqual(
    chipsOf('main').map((c) => [c.name, c.value]),
    [['db_pass', 'hunter2!']],
  );
  assert.equal(m.$('.dialog'), null);
  await act(async () => void useSecretChips.setState({ adding: 'main' }));
  const hint = () => m.host.ownerDocument.querySelector('.secret-hint')!.textContent;
  assert.equal(hint(), 'The agent only gets a file. Output shows dots.');
  await m.type('[aria-label="Secret"]', 'postgres');
  assert.equal(hint(), 'Too short or common to hide in output.');
  assert.equal(m.$('[aria-label="Secret"]').getAttribute('aria-describedby'), m.host.ownerDocument.querySelector('.secret-hint')!.id);
  await m.click(m.button('Cancel'));
  assert.equal(m.$('.dialog'), null);
  addChip('main', 'db_pass', 'x');
  assert.equal(chipsOf('main')[1].name, 'db_pass_2');
  await m.close();
});

test('the card saves, hands over a saved one, declines, and says why it could not', async () => {
  reset();
  const card = (saved: boolean) =>
    createElement(SecretCard, { id: 'a', threadId: 'main', params: { kind: 'secretRequest', name: 'T', reason: 'why', saved } as any });
  let m = await render(card(false));
  assert.ok(m.button('Save').hasAttribute('disabled'));
  await m.enter('input');
  const hint = () => m.$('.secret-hint').textContent;
  assert.equal(hint(), 'The agent only gets a file. Output shows dots.');
  await m.type('input', '4711');
  assert.equal(hint(), 'Too short or common to hide in output.');
  assert.ok(!m.button('Save').hasAttribute('disabled'), 'it is kept all the same');
  await m.type('input', 'the-token');
  assert.equal(hint(), 'The agent only gets a file. Output shows dots.');
  await m.enter('input', 'a');
  await m.click(m.button('Save'));
  await m.enter('input');
  assert.deepEqual(answered, [['a', { value: 'the-token' }]]);
  await m.close();
  m = await render(card(true));
  await m.click(m.button('Use saved'));
  await m.close();
  failing = new Error('full');
  m = await render(card(false));
  await m.click(m.button('Decline'));
  assert.deepEqual(answered.slice(1), [
    ['a', {}],
    ['a', null],
  ]);
  assert.ok(!m.button('Decline').hasAttribute('disabled'));
  await m.close();
});

test('Settings lists name, chat and last use, and deletes', async () => {
  reset();
  rows = [
    { id: '1', name: 'A', chatId: 'c', usedAt: 1 },
    { id: '2', name: 'B', chatId: null, usedAt: 1 },
  ];
  f.state.threads = { c: { name: 'Chat' } };
  const m = await render(createElement(SavedSecrets));
  assert.match(m.host.textContent!, /Chat · used now/);
  assert.match(m.host.textContent!, /No chat/);
  assert.match(m.host.textContent!, /can send it to its model/);
  await m.click('[aria-label="Delete A"]');
  assert.deepEqual(removed, ['1']);
  assert.ok(!m.host.textContent!.includes('No chat'));
  await m.close();
});

test('a secret saved before is handed to this chat by its id, never its value', async () => {
  reset();
  saved.length = 0;
  rows = [{ id: 'old', name: 'DB', chatId: 'other', usedAt: 1 }];
  const m = await render(composer());
  await act(async () => void useSecretChips.setState({ adding: 'main' }));
  assert.match(m.$('.secret-saved').textContent!, /DB.*No chat/);
  await m.click('.secret-saved-row');
  assert.equal(m.$('.dialog'), null);
  assert.equal(m.$<HTMLInputElement>('.secret-chip-name').readOnly, true);
  assert.ok(!m.host.textContent!.includes('Keep as text'));
  await m.click('[aria-label="Send"]');
  assert.deepEqual(saved, [['main', [{ name: 'DB', from: 'old' }]]]);
  await m.close();
  rows = [];
});

test('a fork of a chat that holds secrets says that its history names their files', async () => {
  const { noteForkedSecrets } = await import('../src/store/secretFork.ts');
  f.notices = [];
  rows = [{ id: '1', name: 'A', chatId: 'main', usedAt: 1 }];
  for (const [chat, fork] of [
    ['main', 'f'],
    ['other', 'f'],
    ['main', undefined],
  ] as const)
    assert.equal(noteForkedSecrets(chat, fork), fork);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.notices, [["The fork's history names this chat's secret files"]]);
  rows = [];
});

const LINES = ['-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', '-----END PRIVATE KEY-----'];
const drop = async (el: HTMLElement, text: string) => {
  const event = new window.Event('drop', { bubbles: true, cancelable: true }) as any;
  event.dataTransfer = { getData: () => text };
  await act(async () => void el.dispatchEvent(event));
  return event.defaultPrevented as boolean;
};

test('a value of several lines is kept whole, shown as dots and its lines, and cleared; one line is typed as ever', async () => {
  reset();
  answered.length = 0;
  const m = await render(
    createElement(SecretCard, { id: 'a', threadId: 'main', params: { kind: 'secretRequest', name: 'DEPLOY_KEY', reason: '' } as any }),
  );
  const field = () => m.$<HTMLInputElement>('[aria-label="DEPLOY_KEY"]');
  assert.equal(await paste(field(), 'one-line-value\r\n'), false, 'the field takes a single line itself');
  assert.equal(await paste(field(), `\r\n${LINES.join('\r\n')}\r\n\r\n`), true);
  assert.equal(field().value, '\u2022\u2022\u2022\u2022\u2022\u2022 3 lines');
  assert.deepEqual([field().type, field().readOnly], ['text', true]);
  assert.ok(!m.host.innerHTML.includes('MIIEv'), 'nor is it anywhere a screen reader reads');
  await m.click(m.button('Clear'));
  assert.deepEqual([field().value, field().type, document.activeElement === (field() as any)], ['', 'password', true]);
  assert.equal(m.button('Clear'), undefined);
  assert.equal(await drop(field(), LINES.join('\n')), true);
  await m.enter('[aria-label="DEPLOY_KEY"]');
  assert.deepEqual(answered, [['a', { value: `${LINES.join('\n')}\n` }]], 'whole, with one line break at its end');
  await m.close();

  // the same field in the dialog
  const c = await render(composer());
  await act(async () => void useSecretChips.setState({ adding: 'main' }));
  await c.type('[aria-label="Name"]', 'PEM');
  await paste(c.$('[aria-label="Secret"]'), LINES.join('\n'));
  await c.enter('[aria-label="Secret"]');
  assert.deepEqual(
    chipsOf('main').map((chip) => chip.value),
    [`${LINES.join('\n')}\n`],
  );
  await c.close();
});

test('Use saved for a secret deleted meanwhile says so and asks for it; a card answered elsewhere is only let go', async () => {
  reset();
  answered.length = 0;
  f.notices.length = 0;
  const said = () => f.notices.map((notice: any[]) => notice[0]);
  const m = await render(
    createElement(SecretCard, { id: 'a', threadId: 'main', params: { kind: 'secretRequest', name: 'T', reason: '', saved: true } as any }),
  );
  taken = false;
  await m.click(m.button('Decline'));
  assert.deepEqual([said(), m.button('Decline').hasAttribute('disabled')], [[], false]);
  await m.click(m.button('Use saved'));
  assert.deepEqual(said(), ['That secret was deleted. Enter it again.']);
  assert.ok(m.button('Save').hasAttribute('disabled'), 'there is nothing saved to use');
  assert.match(m.$<HTMLInputElement>('input').placeholder, /^Paste it here/);
  taken = true;
  await m.type('input', 'typed-again');
  await m.enter('input');
  assert.deepEqual(answered.at(-1), ['a', { value: 'typed-again' }]);
  assert.equal(said().length, 1);
  await m.close();
});

test('a message whose audio could not be kept gives its secret chips back', async () => {
  for (const [how, prepare] of [
    ['it failed', () => Promise.reject(new Error('Audio storage did not respond'))],
    ['the draft changed', () => Promise.resolve(null)],
  ] as const) {
    reset();
    f.audio = prepare;
    f.state.drafts = { main: { text: 'listen', attachments: [{ id: 'v', kind: 'audio', name: 'v.webm', path: '/v.webm' }] } };
    const m = await render(composer());
    await act(async () => addChip('main', 'T', KEY));
    saved.length = 0;
    await m.click('[aria-label="Send"]');
    assert.equal(saved.length, 1, how);
    assert.deepEqual(f.sent, [], how);
    assert.deepEqual(
      chipsOf('main').map((c) => [c.name, c.value]),
      [['T', KEY]],
      how,
    );
    await m.close();
  }
});
