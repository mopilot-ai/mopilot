// Reply to a whole message (flag `chat.replyToMessage`), the same on Codex, Claude Code and ACP chats since it is words in the composer: the quote goes ahead of what is typed under who said it, into the saved draft with no composer on screen; a sent quote jumps to the message Reply recorded, and one with no record to the message its words are found in.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, useRef, useState } from 'react';
import { mockStore, render, settle, setStore, resetStore, moduleCalls, callsTo, state } from './support/thread-kit.ts';
import type { Attachment } from '../src/store/types.ts';
import {
  asQuoted,
  attributed,
  findQuoted,
  ownWords,
  quotedWords,
  quoteOf,
  quoteParts,
  withQuote,
  QUOTE_MAX,
} from '../shared/quotedReply.mjs';

mockStore({ get: () => state });
const { replyToMessage, quotedEntry, jumpToQuoted, useQuoteJumps } = await import('../src/session/replyToMessage.ts');
const { recordedSource, rememberQuoteSource } = await import('../src/session/quoteSources.ts');
const { useComposerText } = await import('../src/components/composer/useComposerText.ts');
const { navigationItems } = await import('../src/session/threadNavigation.ts');
const { dispatchComposerText } = await import('../src/lib/composerEvents.ts');

beforeEach(() => {
  resetStore();
  moduleCalls.length = 0;
});

const YOU = { role: 'you', entry: 'e' } as const;

test('a whole message is quoted by its own words, cut when long, after earlier quotes and ahead of typed words', () => {
  assert.equal(quoteOf('a\r\n\nb  '), '> a\n>\n> b');
  assert.equal(quoteOf('  '), '');
  assert.ok(quoteOf('x'.repeat(QUOTE_MAX + 5)).endsWith('x…'));
  assert.equal(withQuote('typed', 'one'), '> one\n\ntyped');
  assert.equal(withQuote('> one\n\ntyped', 'two'), '> one\n\n> two\n\ntyped');
  assert.equal(withQuote('> one\n\ntyped', 'one'), '> one\n\ntyped');
  assert.equal(withQuote('', 'one'), '> one\n\n');
  assert.equal(withQuote('typed', ' '), 'typed');
  assert.equal(ownWords('> old\n\nnew words'), 'new words');
  assert.equal(ownWords('> only a quote'), 'only a quote');
  assert.equal(ownWords('plain'), 'plain');
});

const replies = (...texts: string[]) => texts.map((text) => ({ text, role: 'agent' }));

test('a quote with no record finds the newest message it was taken from, through Markdown marks and a cut end, never a message that only quoted it', () => {
  const messages = replies('Run `npm test` **first**', 'something else', '> Run npm test first\n\nok', 'Run npm test first, then lint');
  assert.equal(findQuoted(messages, 'npm test first'), 3);
  assert.equal(findQuoted(messages.slice(0, 3), 'Run npm test fir…'), 0);
  assert.equal(findQuoted(replies('see [the docs](https://x.example/a)'), 'see the docs'), 0);
  assert.equal(findQuoted(messages, 'absent words here'), -1);
  assert.equal(findQuoted(messages, '**'), -1);
  assert.deepEqual(quotedWords('> a\n\n> b\n> c\n\nwords'), ['a', 'b\nc']);
  assert.deepEqual(quotedWords('words'), []);
});

test('under 12 characters nothing is matched by words, not even a message that is exactly them', () => {
  assert.equal(findQuoted(replies('ok', 'okay then'), 'ok'), -1);
  assert.equal(findQuoted(replies('elevenchars'), 'elevenchars'), -1);
  assert.equal(findQuoted(replies('twelve chars'), 'twelve chars'), 0);
  assert.equal(findQuoted(replies('ok then, do it'), 'Codex:\nok', ['Codex']), -1, 'the author line does not count');
});

test('the role a quote names is preferred; a quote naming nobody prefers a reply', () => {
  const said = [
    { text: 'the same long sentence', role: 'you' },
    { text: 'the same long sentence', role: 'agent' },
    { text: 'the same long sentence', role: 'you' },
  ];
  assert.equal(findQuoted(said, 'the same long sentence'), 1);
  assert.equal(findQuoted(said, 'You:\nthe same long sentence'), 2);
  assert.equal(findQuoted(said, 'Kimi:\nthe same long sentence', ['Codex', 'Kimi']), 1);
  assert.equal(findQuoted(said.slice(0, 1), 'the same long sentence'), 0, 'the other role when it alone holds them');
  assert.equal(findQuoted(replies('Note: the plan holds'), 'Note:\nthe plan holds'), 0, 'a first line that names nobody is words');
  assert.deepEqual(quoteParts('You:', []), { role: null, words: 'You:' });
  assert.equal(asQuoted(attributed('You', 'a\n\nb  ')), 'You:\na\n\nb');
  assert.equal(asQuoted('  '), '');
});

const turn = (id: string, said: string, reply: string) => ({
  id,
  status: 'completed',
  itemTimes: {},
  items: [
    { type: 'userMessage', id: `${id}-u`, content: [{ type: 'text', text: said }] },
    { type: 'agentMessage', id: `${id}-a`, text: reply, phase: 'final_answer' },
  ],
});
const TURNS = [
  turn('t1', 'first question', 'the build failed'),
  turn('t2', '> the build failed\n\nwhy?', 'the build failed because of a typo'),
] as never;
const [E1, E2] = navigationItems(TURNS).map((e) => e.id);

test('the jump looks only before the quoting message, never at its own turn, and a reply is reached through its prompt', () => {
  assert.equal(quotedEntry('c1', TURNS, E2, 'the build failed'), E1);
  assert.equal(quotedEntry('c1', TURNS, E2, 'first question'), E1);
  assert.equal(quotedEntry('c1', TURNS, E2, 'because of a typo'), null);
  assert.equal(quotedEntry('c1', TURNS, E1, 'first question'), null);
  assert.equal(quotedEntry('c1', TURNS, 'gone', 'first question'), null);
});

// two replies that say the same word, a quote of the first sent after both, then a quote of the second
const SAID = [turn('a', 'run the first one', 'ok'), turn('b', 'run the second one', 'ok')];
const QUOTING = turn('c', '> Codex:\n> ok\n\nwhy the first?', 'because');
const AGAIN = turn('d', '> Codex:\n> ok\n\nand the second?', 'also');
const ids = (turns: unknown[]) => navigationItems(turns as never).map((e) => e.id);

test('a quote jumps by the id Reply recorded, also when another message says the same and the words are too short to search', () => {
  setStore({ runtime: { dup: { turns: SAID } } });
  replyToMessage('dup', 'ok', { role: 'agent', turnId: 'a' });
  const [A, B] = ids(SAID);
  const first = [...SAID, QUOTING];
  const C = ids(first)[2];
  assert.equal(quotedEntry('dup', first as never, C, 'Codex:\nok'), A, 'the older of the two, not the newest match');
  setStore({ runtime: { dup: { turns: first } } });
  replyToMessage('dup', 'ok', { role: 'agent', turnId: 'b' });
  const second = [...first, AGAIN];
  const D = ids(second)[3];
  assert.equal(quotedEntry('dup', second as never, D, 'Codex:\nok'), B);
  assert.equal(quotedEntry('dup', second as never, C, 'Codex:\nok'), A, 'the later Reply leaves the earlier quote where it was');
  // its source is not loaded any more (older, deleted or rewound): nothing else is taken for it
  assert.equal(quotedEntry('dup', [QUOTING] as never, ids([QUOTING])[0], 'Codex:\nok'), null);
  assert.equal(quotedEntry('elsewhere', second as never, D, 'Codex:\nok'), null, 'no record and too short for its words');
});

test('a quote of the person 19s own message records that message; a reply of a turn that is gone records none', () => {
  const [A] = ids(SAID);
  setStore({ runtime: { mine: { turns: SAID } } });
  replyToMessage('mine', 'run the first one', { role: 'you', entry: A });
  replyToMessage('mine', 'never loaded', { role: 'agent', turnId: 'gone' });
  replyToMessage('mine', '  ', { role: 'you', entry: A });
  const all = [...SAID, turn('e', '> You:\n> run the first one\n\nagain', 'done')];
  assert.equal(recordedSource('mine', 'You:\nrun the first one', ids(all), ids(all)[2]), A);
  assert.equal(recordedSource('mine', 'Codex:\nnever loaded', ids(all), ids(all)[2]), null);
  assert.equal(recordedSource('mine', 'You:\nrun the first one', ids(all), A), null, 'a message older than the Reply is not its quote');
  assert.equal(callsTo('store:setDraft').length, 2, 'a blank message quotes nothing');
});

test('a record holds for this window when storage refuses it or reads back as nothing usable', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.method(window.localStorage, 'setItem', () => {
    throw new Error('full');
  });
  t.mock.method(window.localStorage, 'getItem', () => '{not json');
  rememberQuoteSource('full', { words: 'w', source: 's', after: [] });
  assert.equal(recordedSource('full', 'w', ['s', 'm'], 'm'), 's');
  assert.equal(warn.mock.callCount(), 3);
});

test('a transcript goes where its own chat asks, and says when the message cannot be found', async () => {
  const went: string[] = [];
  const Probe = () => (useQuoteJumps('c1', TURNS, (id) => went.push(id)), null);
  const v = await render(h(Probe));
  await settle(() => jumpToQuoted({ threadId: 'other', from: E2, quote: 'the build failed' }));
  assert.deepEqual(went, []);
  await settle(() => jumpToQuoted({ threadId: 'c1', from: E2, quote: 'the build failed' }));
  assert.deepEqual(went, [E1]);
  await settle(() => jumpToQuoted({ threadId: 'c1', from: E2, quote: 'gone words' }));
  assert.deepEqual(callsTo('store:toast'), [["Couldn't find the quoted message."]]);
  await v.unmount();
});

test('with the composer on screen, Reply puts the quote ahead of the typed words and focuses it', async () => {
  let focused = 0;
  let text = '';
  const carets: number[][] = [];
  const Probe = () => {
    const [value, setValue] = useState('typed');
    const [, setAttachments] = useState<Attachment[]>([]);
    // an editor whose value is what React drew, as the composer's is by the time its parent's layout effect runs
    const input = useRef({
      focus: () => void focused++,
      get value() {
        return text;
      },
      setSelectionRange: (start: number, end: number) => void carets.push([start, end]),
    });
    useComposerText('c1', true, setValue, setAttachments, input);
    text = value;
    return null;
  };
  setStore({ activeThreadId: 'c1' });
  const v = await render(h(Probe));
  await settle(() => replyToMessage('c1', '> older\n\nthe words', YOU));
  assert.equal(text, '> You:\n> the words\n\ntyped');
  assert.ok(focused >= 1);
  assert.deepEqual(carets, [[text.length, text.length]], 'the caret is after the quote and the words');
  assert.equal(callsTo('store:setDraft').length, 0);
  // other inserts leave the caret to the composer, as they did before Reply
  await settle(() => void dispatchComposerText(window, 'c1', 'more'));
  await settle(() => void dispatchComposerText(window, 'c1', 'last'));
  await settle(() => void dispatchComposerText(window, 'c1', 'first', [], true));
  assert.equal(text, 'first\n> You:\n> the words\n\ntyped\nmore\nlast');
  assert.equal(carets.length, 1);
  await v.unmount();
});

test('a quote asks nothing of a composer with no editor yet, and a chat switched away moves no caret', async () => {
  const carets: number[][] = [];
  let move = (_id: string) => {};
  const Probe = ({ editor }: { editor: boolean }) => {
    const [id, setId] = useState('c3');
    move = setId;
    const [, setValue] = useState('');
    const [, setAttachments] = useState<Attachment[]>([]);
    const input = useRef(editor ? { focus() {}, value: '', setSelectionRange: (a: number, b: number) => void carets.push([a, b]) } : null);
    useComposerText(id, true, setValue, setAttachments, input);
    return null;
  };
  const bare = await render(h(Probe, { editor: false }));
  await settle(() => replyToMessage('c3', 'words', YOU));
  await bare.unmount();
  const v = await render(h(Probe, { editor: true }));
  await settle(() => replyToMessage('c3', 'words', YOU));
  assert.equal(carets.length, 1);
  await settle(() => move('c4'));
  assert.equal(carets.length, 1);
  await v.unmount();
  // a plain insert into an empty composer, then after a line already ended
  let drawn = '';
  const Empty = () => {
    const [value, setValue] = useState('');
    const [, setAttachments] = useState<Attachment[]>([]);
    useComposerText('c5', true, setValue, setAttachments, useRef(null));
    drawn = value;
    return null;
  };
  const empty = await render(h(Empty));
  await settle(() => void dispatchComposerText(window, 'c5', 'a\n'));
  await settle(() => void dispatchComposerText(window, 'c5', 'b'));
  assert.equal(drawn, 'a\nb');
  await empty.unmount();
});

test('with no composer of the chat on screen, the quote waits in its saved draft', () => {
  replyToMessage('c2', 'words', YOU);
  setStore({ drafts: { c2: { text: 'typed', attachments: [{ name: 'a' }] } } });
  replyToMessage('c2', 'words', YOU);
  const drafts = callsTo('store:setDraft').map(([key, draft]) => [key, (draft as any).text, (draft as any).attachments.length]);
  assert.deepEqual(drafts, [
    ['c2', '> You:\n> words\n\n', 0],
    ['c2', '> You:\n> words\n\ntyped', 1],
  ]);
});
