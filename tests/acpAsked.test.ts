// A choice-only ACP form (opencode's question tool) reads as the app's question card, and the card's answers go back to the agent as the form's own typed values (shared/acpAsked.mjs, electron/harness/acp/questions.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseAcpForm } from '../shared/acpForm.mjs';
import { formAsked, formAskedAnswer } from '../shared/acpAsked.mjs';
import { DISMISSED_ANSWER, NO_PREFERENCE, OTHER_UNTYPED } from '../src/lib/answeredQuestions.ts';
import { fakeSpawn } from './support/electron-acp-fake.ts';
const require = createRequire(import.meta.url);
const { AcpHost } = require('../electron/harness/acp.cjs');
const { AcpQuestions } = require('../electron/harness/acp/questions.cjs');

/** What opencode sends for two questions, each with its own-answer field (`<key>_custom`, "(other)"). */
const OPENCODE = {
  type: 'object',
  properties: {
    surface: {
      type: 'string',
      title: 'Which surface?',
      description: 'Where do you see it?',
      oneOf: [
        { const: 'chat', title: 'Chat' },
        { const: 'diff', title: 'Diff', description: 'The diff pane' },
      ],
    },
    surface_custom: { type: 'string', title: 'Which surface? (other)', description: 'Type your own answer' },
    flashes: {
      type: 'array',
      title: 'What flashes?',
      items: {
        anyOf: [
          { const: 'page', title: 'The whole page' },
          { const: 'colors', title: 'Code colors' },
        ],
      },
    },
    flashes_custom: { type: 'string', title: 'What flashes? (other)', description: 'Add your own answer' },
  },
};
const form = parseAcpForm(OPENCODE, 'Questions');
/** A plain choice beside one that takes words, one with no title. */
const mixed = parseAcpForm({
  type: 'object',
  properties: {
    pick: { type: 'string', enum: ['a', 'b'] },
    note: { type: 'string', title: ' ', enum: ['x'] },
    note_custom: { type: 'string' },
  },
});
const card = (answers: Record<string, string[]>) => ({
  action: 'accept',
  content: { answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, { answers: v }])) },
});

test('the card speaks the transcript’s own answer words', () => {
  // shared/acpAsked.mjs keeps its own copy; they must agree
  const source = readFileSync(new URL('../shared/acpAsked.mjs', import.meta.url), 'utf8');
  for (const words of [NO_PREFERENCE, DISMISSED_ANSWER, OTHER_UNTYPED]) assert.ok(source.includes(`'${words}'`), words);
});

test('choice questions with their own-answer fields read as one question each, with Other where the form takes words', () => {
  assert.deepEqual(formAsked(form), [
    {
      id: 'surface',
      question: 'Where do you see it?',
      header: 'Which surface?',
      options: [{ label: 'Chat' }, { label: 'Diff', description: 'The diff pane' }],
      multiSelect: false,
      isOther: true,
      isSecret: false,
    },
    {
      id: 'flashes',
      question: 'What flashes?',
      header: null,
      options: [{ label: 'The whole page' }, { label: 'Code colors' }],
      multiSelect: true,
      isOther: true,
      isSecret: false,
    },
  ]);
  // beside a question that takes words, a plain choice takes none; a raw key with no title or description asks by its key
  assert.deepEqual(formAsked(mixed), [
    {
      id: 'pick',
      question: 'pick',
      header: null,
      options: [{ label: 'a' }, { label: 'b' }],
      multiSelect: false,
      isOther: false,
      isSecret: false,
    },
    { id: 'note', question: 'note', header: null, options: [{ label: 'x' }], multiSelect: false, isOther: true, isSecret: false },
  ]);
});

test('a form that is not opencode’s question shape, or that the card cannot show faithfully, keeps the form card', () => {
  const pair = { a: { type: 'string', enum: ['x', 'y'] }, a_custom: { type: 'string' } };
  const forms: [any, string[]?][] = [
    [{ a: { type: 'string', enum: ['x'] }, note: { type: 'string' } }],
    [{ a: { type: 'string', enum: ['x'] }, ok: { type: 'boolean' } }],
    // a text field that is no choice's own answer is a question of its own
    [{ a: { type: 'string', enum: ['x'] }, b_custom: { type: 'string' } }],
    [{ n: { type: 'number' } }],
    // another agent's plain choice keeps its prompt and required mark on the form card
    [{ confirm: { type: 'string', enum: ['yes', 'no'] } }, ['confirm']],
    [{ confirm: { type: 'string', enum: ['yes', 'no'] } }],
    // a required answer or a default the card would not show
    [pair, ['a']],
    [{ ...pair, a: { type: 'string', enum: ['x', 'y'], default: 'x' } }],
    // options the card cannot tell apart, or that read as a skip, a dismissal or an empty Other
    [
      {
        ...pair,
        a: {
          type: 'string',
          oneOf: [
            { const: 'us', title: 'Prod' },
            { const: 'eu', title: 'Prod' },
          ],
        },
      },
    ],
    ...[NO_PREFERENCE, DISMISSED_ANSWER, OTHER_UNTYPED].map((label): [any] => [{ ...pair, a: { type: 'string', enum: ['x', label] } }]),
    // labels the card's trimmed answers could not match back
    [{ ...pair, a: { type: 'string', enum: ['x', 'Yes '] } }],
    [{ ...pair, a: { type: 'string', enum: ['x', ''] } }],
    // a limit an answer could break: a choice count or an own-answer length
    [{ b: { type: 'array', items: { enum: ['x', 'y'] }, maxItems: 1 }, b_custom: { type: 'string' } }],
    [{ ...pair, a_custom: { type: 'string', maxLength: 10 } }],
  ];
  for (const [properties, required] of forms)
    assert.equal(formAsked(parseAcpForm({ type: 'object', properties, required })), null, JSON.stringify(properties));
  assert.equal(formAsked({ fields: [] }), null);
  assert.equal(formAsked(null as any), null);
});

test('the card’s answers become the form’s values: labels to values, own words to the text field, skips left out', () => {
  assert.deepEqual(
    { ...formAskedAnswer(form, card({ surface: ['Diff'], flashes: ['The whole page', 'Code colors'] })).content },
    {
      surface: 'diff',
      flashes: ['page', 'colors'],
    },
  );
  assert.deepEqual(
    { ...formAskedAnswer(form, card({ surface: ['  my sidebar '], flashes: ['Code colors', 'the caret'] })).content },
    {
      surface_custom: 'my sidebar',
      flashes: ['colors'],
      flashes_custom: 'the caret',
    },
  );
  // Other with nothing typed, a skip and a malformed question send nothing for those questions
  assert.deepEqual({ ...formAskedAnswer(form, card({ surface: [OTHER_UNTYPED], flashes: [NO_PREFERENCE] })).content }, {});
  assert.deepEqual({ ...formAskedAnswer(form, { action: 'accept', content: { answers: { surface: 'bad' } } }).content }, {});
  // a plain choice with no text field drops words it cannot carry
  assert.deepEqual({ ...formAskedAnswer(mixed, card({ pick: ['zzz'], note: ['x'] })).content }, { note: 'x' });
});

test('a dismissed card declines; decline and cancel pass through; anything else is not an answer', () => {
  assert.deepEqual(formAskedAnswer(form, card({ surface: [DISMISSED_ANSWER], flashes: [DISMISSED_ANSWER] })), { action: 'decline' });
  assert.deepEqual(formAskedAnswer(form, { action: 'decline' }), { action: 'decline' });
  assert.deepEqual(formAskedAnswer(form, { action: 'cancel' }), { action: 'cancel' });
  for (const bad of [null, { action: 'accept' }, { action: 'accept', content: { answers: null } }, { action: 'nope' }])
    assert.throws(() => formAskedAnswer(form, bad));
  assert.throws(() => formAskedAnswer({ fields: [] }, card({})));
});

const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
async function setup() {
  const sp = fakeSpawn();
  const events: any[] = [];
  const host = new AcpHost({
    items: { readAsync: async () => [], append() {}, flush() {} },
    quirks: () => ({ label: 'opencode' }),
    resolveBin: () => '/fake',
    spawnFn: sp.spawnFn,
    pty: {},
  });
  host.on('event', (e: any) => events.push(e));
  await host.ensure('acp:fake:one', { chatId: 'chat', cwd: '/work' });
  const ask = async (requestedSchema: any) => {
    const reply = sp.procs[0].request('elicitation/create', { mode: 'form', sessionId: 's1', message: 'Questions', requestedSchema });
    await tick();
    return { reply, question: events.filter((e) => e.kind === 'question').at(-1).question };
  };
  return { host, ask };
}

test('opencode’s questions reach the window as the question card and its answers reach opencode as form values', async () => {
  const { host, ask } = await setup();
  const { reply, question } = await ask(OPENCODE);
  assert.equal(question.fromForm, true);
  assert.deepEqual(
    question.asked.map((q: any) => q.id),
    ['surface', 'flashes'],
  );
  // the written reply is the answer
  const result = host.questions.answer('chat', question.id, card({ surface: ['my own'], flashes: ['Code colors'] }));
  assert.equal(result.status, 'written');
  assert.deepEqual((await reply).result, { action: 'accept', content: { surface_custom: 'my own', flashes: ['colors'] } });
  // a dismissed card declines
  const second = await ask(OPENCODE);
  host.questions.answer('chat', second.question.id, card({ surface: [DISMISSED_ANSWER], flashes: [DISMISSED_ANSWER] }));
  assert.deepEqual((await second.reply).result, { action: 'decline' });
  // a plain cancel (another surface's answer) passes through
  const third = await ask(OPENCODE);
  host.questions.answer('chat', third.question.id, { action: 'cancel' });
  assert.deepEqual((await third.reply).result, { action: 'cancel' });
  host.closeAll();
});

test('a question card form still takes its own typed answer, a field named `answers` included; a real form keeps the form card', async () => {
  const { host, ask } = await setup();
  const typed = await ask(OPENCODE);
  assert.equal(host.questions.answer('chat', typed.question.id, { action: 'accept', content: { surface: 'chat' } }).status, 'written');
  assert.deepEqual((await typed.reply).result, { action: 'accept', content: { surface: 'chat' } });
  // a choice named `answers`: the card's answer (an object by question) and the form's own value (a string) are each read as what they are
  const named = { type: 'object', properties: { answers: { type: 'string', enum: ['A', 'B'] }, answers_custom: { type: 'string' } } };
  const viaCard = await ask(named);
  assert.equal(viaCard.question.fromForm, true);
  assert.equal(host.questions.answer('chat', viaCard.question.id, card({ answers: ['B'] })).status, 'written');
  assert.deepEqual((await viaCard.reply).result, { action: 'accept', content: { answers: 'B' } });
  const dismissed = await ask(named);
  host.questions.answer('chat', dismissed.question.id, card({ answers: [DISMISSED_ANSWER] }));
  assert.deepEqual((await dismissed.reply).result, { action: 'decline' });
  const own = await ask(named);
  assert.equal(host.questions.answer('chat', own.question.id, { action: 'accept', content: { answers: 'A' } }).status, 'written');
  assert.deepEqual((await own.reply).result, { action: 'accept', content: { answers: 'A' } });
  // a real form keeps the form card and its typed answer
  const text = await ask({ type: 'object', properties: { note: { type: 'string' } } });
  assert.equal(text.question.asked, undefined);
  assert.equal(text.question.fromForm, undefined);
  assert.equal(host.questions.answer('chat', text.question.id, { action: 'accept', content: { note: 'hi' } }).status, 'written');
  assert.deepEqual((await text.reply).result, { action: 'accept', content: { note: 'hi' } });
  host.closeAll();
});

test('a machine’s question card is settled by the machine’s receipt, never by this app’s written', () => {
  const published: any[] = [];
  const questions = new AcpQuestions({ emitEvent: (e: any) => published.push(e) });
  const sends: any[] = [];
  questions.openRemote({
    chatId: 'remote',
    label: 'opencode',
    view: { id: 'r1', kind: 'question', form, asked: formAsked(form), fromForm: true, message: 'Questions', toolCallId: null },
    send: async (a: any) => (sends.push(a), true),
  });
  assert.equal(published.at(-1).question.fromForm, undefined);
  questions.answer('remote', 'r1', card({ surface: ['Chat'] }));
  assert.deepEqual(sends, [{ action: 'accept', content: { answers: { surface: { answers: ['Chat'] } } } }]);
});
