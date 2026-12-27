// Sent-message rewind returns input to its original draft after its message view retires.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, resetAll, impl, native } from './support/store-harness.ts';
await import('./support/dom.ts');
(window as any).native = native;
const { act, createElement: h, createContext } = await import('react');
const { mount, click, mockTsx } = await import('./support/composer-kit.ts');
const { store: S, resetState } = await loadStore();
const stub = (path: string, exports: Record<string, any>) => mockTsx(new URL('../src/' + path, import.meta.url), exports);
const passthrough = ({ children }: any) => children;
stub('components/markdown/SkillLink.tsx', { SkillLink: passthrough });
stub('components/thread/view/sentSkill.ts', { useSentSkill: () => null });
stub('components/ui/ImageLightbox.tsx', { ZoomableImage: () => null });
stub('components/thread/QuestionReplyBubble.tsx', { QuestionReplyBubble: passthrough });
stub('components/composer/SelectionChip.tsx', { SelectionChip: () => null });
stub('components/ui/Popover.tsx', { Tooltip: passthrough });
stub('components/markdown/MessagePathLink.tsx', { FileMentionLink: ({ token }: any) => token });
stub('components/thread/PeerMessages.tsx', { PeerContext: createContext([]) });
stub('components/diff/DiffComments.tsx', { linesLabel: () => '' });
stub('components/thread/view/ReadAloud.tsx', { ReadAloud: () => null });
stub('components/thread/view/TurnReplay.tsx', { TurnReplay: () => null });
stub('session/chatActions.ts', { rateReply: async () => true });
stub('session/replyToMessage.ts', { replyToMessage: () => {}, jumpToQuoted: () => {} });
const { MessageActions } = await import('../src/components/thread/view/MessageActions.tsx');
const { UserMessage } = await import('../src/components/thread/view/UserMessage.tsx');
const { withSelections } = await import('../shared/selections.mjs');
beforeEach(() => {
  resetState();
  resetAll();
});
async function begin(text = 'edit me', quoted: any[] = ['quote']) {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  impl['run.runSemantic'] = () =>
    new Promise((r, j) => {
      resolve = r;
      reject = j;
    });
  S.useStore.setState({
    drafts: { origin: { text: 'unsent draft', attachments: [], goal: true }, other: { text: 'other draft', attachments: [] } },
  } as any);
  const m = await mount(
    h(UserMessage, {
      threadId: 'origin',
      turnId: 'turn',
      userIndex: 0,
      canEdit: true,
      item: { type: 'userMessage', id: 'message', content: [{ type: 'text', text: withSelections(text, quoted) }] },
    } as any),
  );
  await click(m.host.querySelector('[aria-label="Edit message"]'));
  return { m, resolve, reject };
}
test('successful native rewind after view disposal retains text and selection in originating saved draft', async () => {
  const { m, resolve } = await begin();
  await m.unmount();
  await act(async () => resolve({ ok: true, value: true }));
  const draft = S.useStore.getState().drafts.origin;
  assert.equal(draft.text, 'unsent draft\nedit me');
  assert.deepEqual(
    draft.attachments.map((a) => a.text),
    ['quote'],
  );
  assert.equal(draft.goal, true);
  assert.equal(S.useStore.getState().drafts.other.text, 'other draft');
});

for (const result of [
  { ok: true, value: false },
  { ok: false, reason: 'unsupported' },
])
  test(`rewind without success leaves draft unchanged: ${JSON.stringify(result)}`, async () => {
    const { m, resolve } = await begin();
    await act(async () => resolve(result));
    assert.equal(S.useStore.getState().drafts.origin.text, 'unsent draft');
    assert.deepEqual(S.useStore.getState().drafts.origin.attachments, []);
    await m.unmount();
  });
test('rejected native rewind retains existing input without inventing successful recovery', async () => {
  const { m, reject } = await begin();
  await m.unmount();
  await act(async () => reject(new Error('rewind failed')));
  assert.equal(S.useStore.getState().toasts.at(-1)?.text, "Couldn't edit: rewind failed");
  assert.equal(S.useStore.getState().drafts.origin.text, 'unsent draft');
});
test('input written while native rewind is pending survives recovery', async () => {
  const { m, resolve } = await begin();
  await m.unmount();
  S.setDraft('origin', { text: 'latest draft', attachments: [{ kind: 'file', name: 'keep', path: '/keep' }], goal: true });
  await act(async () => resolve({ ok: true, value: true }));
  assert.equal(S.useStore.getState().drafts.origin.text, 'latest draft\nedit me');
  assert.deepEqual(
    S.useStore.getState().drafts.origin.attachments.map((a) => a.name),
    ['keep', 'Selection'],
  );
});

for (const reverse of [false, true])
  test(`independent accepted rewind deliveries combine once in completion order (reverse=${reverse})`, async () => {
    const first = await begin('first');
    const second = await begin('second');
    await first.m.unmount();
    await second.m.unmount();
    const ordered = reverse ? [second, first] : [first, second];
    for (const op of ordered) await act(async () => op.resolve({ ok: true, value: true }));
    assert.equal(S.useStore.getState().drafts.origin.text, reverse ? 'unsent draft\nsecond\nfirst' : 'unsent draft\nfirst\nsecond');
    assert.deepEqual(
      S.useStore.getState().drafts.origin.attachments.map((a) => a.text),
      ['quote', 'quote'],
    );
  });

test('a sent file quote shows its chip, and editing the message returns it to the draft', async () => {
  const quote = { path: '/repo/store.ts', startLine: 2, endLine: 3 };
  const { m, resolve } = await begin('about it', [{ quote, text: 'two\nthree' }]);
  assert.equal(m.host.querySelector('.quote-chip')!.textContent, 'store.ts 2-3');
  await act(async () => resolve({ ok: true, value: true }));
  const [back] = S.useStore.getState().drafts.origin.attachments;
  assert.equal(back.text, 'two\nthree');
  assert.deepEqual({ ...back.quote, id: undefined }, { ...quote, id: undefined });
  await m.unmount();
});

/** A sent message with pictures and files, as each harness's transcript keeps them. */
async function editWith(content: any[]) {
  let calls = 0;
  impl['run.runSemantic'] = async () => (calls++, { ok: true, value: true });
  S.useStore.setState({ drafts: { origin: { text: '', attachments: [] } } } as any);
  const item = { type: 'userMessage', id: 'message', content };
  const m = await mount(h(UserMessage, { threadId: 'origin', turnId: 'turn', userIndex: 0, canEdit: true, item } as any));
  await click(m.host.querySelector('[aria-label="Edit message"]'));
  await act(async () => new Promise((r) => setImmediate(r)));
  await m.unmount();
  return { calls, draft: S.useStore.getState().drafts.origin };
}

test('editing a message gives its pictures and files back with its words', async () => {
  impl['fs.readImageDataUrl'] = async (path: string) => `data:image/png;base64,${path.length}`;
  impl['fs.saveTempImage'] = async () => '/tmp/recovered.png';
  const named = '# Files mentioned by the user:\n\n## notes.md: /repo/notes.md\n\n## My request:\n\nlook';
  const { calls, draft } = await editWith([
    { type: 'text', text: named },
    { type: 'localImage', path: '/shots/a.png' },
    { type: 'mention', name: 'b.txt', path: '/repo/b.txt' },
    { type: 'image', url: 'data:image/png;base64,AAAA' },
  ]);
  assert.equal(calls, 1);
  assert.equal(draft.text, 'look');
  assert.deepEqual(
    draft.attachments.map((a: any) => [a.kind, a.path, !!a.previewUrl]),
    [
      ['file', '/repo/notes.md', false],
      ['image', '/shots/a.png', true],
      ['file', '/repo/b.txt', false],
      ['image', '/tmp/recovered.png', true],
    ],
  );
});

test('editing a message gives its response annotations and diff comments back with their notes', async () => {
  const diff = {
    path: 'src/a.ts',
    workspace: '/repo',
    startSide: 'L' as const,
    startLine: 5,
    endSide: 'R' as const,
    endLine: 7,
    hunk: '+const a = 1;',
  };
  const sent = withSelections('look', [
    { kind: 'selection', text: 'quoted reply', annotationId: '1', annotation: 'my note' },
    { kind: 'selection', text: diff.hunk, annotationId: '2', annotation: 'rename it', diff },
  ] as any);
  const { draft } = await editWith([{ type: 'text', text: sent }]);
  assert.equal(draft.text, 'look');
  assert.deepEqual(
    draft.attachments.map((a: any) => [a.name, a.text, a.annotation, a.diff]),
    [
      ['Annotation', 'quoted reply', 'my note', undefined],
      ['Diff comment', diff.hunk, 'rename it', diff],
    ],
  );
});

test('a diff comment whose lines cannot be read stops the edit before anything is rewound', async () => {
  const sent = '\n# Diff comments:\n\n## User Comment 1\nFile: src/a.ts\nSide: R\nLines: ?\nComment:\nwhy\n\n## My request:\nlook\n';
  const { calls } = await editWith([{ type: 'text', text: sent }]);
  assert.equal(calls, 0);
});

test('a picture that cannot come back stops the edit before anything is rewound', async () => {
  impl['fs.saveTempImage'] = async () => null;
  const { calls, draft } = await editWith([
    { type: 'text', text: 'look' },
    { type: 'image', url: 'data:image/png;base64,AAAA' },
  ]);
  assert.equal(calls, 0);
  assert.equal(draft.text, '');
  assert.equal(S.useStore.getState().toasts.at(-1)?.text, "Couldn't edit: a picture could not be saved.");
});

test('a second click while the pictures are read does nothing, and a turn that started meanwhile stops the edit', async () => {
  let saved!: (path: string) => void;
  let saves = 0;
  impl['fs.saveTempImage'] = () => (saves++, new Promise<string>((r) => (saved = r)));
  impl['fs.readImageDataUrl'] = async () => 'data:image/png;base64,AAAA';
  let calls = 0;
  impl['run.runSemantic'] = async () => (calls++, { ok: true, value: true });
  S.useStore.setState({ drafts: { origin: { text: '', attachments: [] } } } as any);
  const item = { type: 'userMessage', id: 'message', content: [{ type: 'image', url: 'data:image/png;base64,AAAA' }] };
  const m = await mount(h(UserMessage, { threadId: 'origin', turnId: 'turn', userIndex: 0, canEdit: true, item } as any));
  const edit = m.host.querySelector('[aria-label="Edit message"]');
  await click(edit);
  await click(edit);
  assert.equal(saves, 1);
  S.useStore.setState({ runtime: { origin: { activeTurnId: 'next', turns: [{ id: 'next', items: [] }] } } } as any);
  await act(async () => saved('/tmp/recovered.png'));
  await act(async () => new Promise((r) => setImmediate(r)));
  assert.equal(calls, 0);
  assert.equal(S.useStore.getState().toasts.at(-1)?.text, "Couldn't edit: the chat moved on.");
  await m.unmount();
});

test('a message with nothing to bring back is still rewound', async () => {
  const { calls, draft } = await editWith([]);
  assert.equal(calls, 1);
  assert.deepEqual(draft.attachments, []);
});

test('an agent with no way to rewind is offered no Edit message', async () => {
  impl['session.caps'] = async () => ({ kind: 'acp:kimi', tier: 2, caps: { rewind: { state: 'absent', via: 'none' } } });
  const item = { type: 'userMessage', id: 'message', content: [{ type: 'text', text: 'hi' }] };
  const m = await mount(h(UserMessage, { threadId: 'other-chat', turnId: 'turn', userIndex: 0, canEdit: true, item } as any));
  await act(async () => new Promise((r) => setImmediate(r)));
  assert.equal(m.host.querySelector('[aria-label="Edit message"]'), null);
  await m.unmount();
});

test('an agent that cannot fork is offered no Fork chat from here, unless the chat switched agents', async () => {
  impl['session.caps'] = async () => ({ kind: 'acp:kimi', tier: 2, caps: { fork: { state: 'absent', via: 'none' } } });
  const m = await mount(h(MessageActions, { text: 'Answer', threadId: 'cannot-fork', turnId: 'turn', itemId: 'item' }));
  await act(async () => new Promise((r) => setImmediate(r)));
  const fork = () => m.host.querySelector('[aria-label="Fork chat from here"]');
  assert.equal(fork(), null);
  await act(async () => S.useStore.setState({ segments: { 'cannot-fork': [{}, {}] } } as any));
  assert.ok(fork());
  await m.unmount();
});

test('copying your own message asks once when it holds a private detail that is hidden', async () => {
  S.useStore.setState((s: any) => ({ prefs: { ...s.prefs, hidePrivateDetails: true } }));
  const item = { type: 'userMessage', id: 'message', content: [{ type: 'text', text: 'write to amy@example.com' }] };
  const m = await mount(h(UserMessage, { threadId: 'origin', turnId: 'turn', userIndex: 0, canEdit: true, item } as any));
  const copy = () => m.host.querySelector('.user-actions [aria-label^="Copy"]')!;
  assert.equal(copy().getAttribute('aria-label'), 'Copy');
  await click(copy());
  assert.equal(copy().getAttribute('aria-label'), 'Copy with hidden details');
  await m.unmount();
});
