// What `opencode serve` asks the user and how the answer goes back: permissions (a sub-agent's, one whose start was missed,
// one the server settled itself) and questions shown as the chat's form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { Refuse, openedAgent } from './support/opencode-native-serve.ts';

const require = createRequire(import.meta.url);
const { schemaOf, answerOf, questionContext } = require('../electron/harness/opencode/native/asks.cjs');

const form = (fields: any[], extra: any = {}) => ({
  id: 'frm_1',
  sessionID: 'ses_1',
  title: 'Questions',
  metadata: { kind: 'question' },
  fields,
  ...extra,
});
const FIELDS = [
  {
    key: 'q',
    type: 'string',
    title: 'Colour',
    required: true,
    options: [
      { value: 'r', label: 'Red', description: 'warm' },
      { value: 'b', label: 'Blue' },
    ],
    custom: true,
  },
  { key: 'm', type: 'multiselect', title: 'Many', required: true, options: [{ value: 'x', label: 'X' }], custom: true },
  { key: 'n', type: 'multiselect', required: true, options: [{ value: 'x', label: 'X' }] },
  { key: 'free', type: 'string', required: true },
  { key: 'loose', type: 'string', default: 'd' },
  { key: 'num', type: 'integer', minimum: 1, maximum: 5 },
  { key: 'f', type: 'number' },
  { key: 'ok', type: 'boolean', default: true },
  { key: 'h', type: 'string', hidden: true, default: 'kept' },
  { key: 'h2', type: 'string', hidden: true },
];

test('a question is a form the chat can show, and its answers go back as opencode takes them', () => {
  const schema = schemaOf(form(FIELDS));
  const { parseAcpForm } = require('../shared/acpForm.mjs');
  assert.equal(parseAcpForm(schema, 'Questions').fields.length, 10);
  assert.deepEqual(schema.required, ['n', 'free']);
  assert.equal(schema.properties.n.minItems, 1);
  assert.equal(schema.properties.free.minLength, 1);
  assert.equal(schema.properties.h, undefined);
  assert.equal(schemaOf(form(FIELDS, { metadata: { kind: 'secret' } })), null);
  assert.equal(schemaOf(form([{ key: 'e', type: 'external' }])), null);
  assert.equal(schemaOf(form([{ key: 'm', type: 'multiselect' }])), null);
  assert.equal(schemaOf(form([{ key: 'w', type: 'string', when: [{}] }])), null);
  assert.equal(schemaOf(form([])), null);
  assert.equal(schemaOf({ metadata: { kind: 'websearch.provider' } }), null);
  assert.deepEqual(answerOf(form(FIELDS), { q: 'r', q_custom: 'Green', m_custom: 'mine', n: ['x'], ok: false }), {
    q: 'Green',
    m: ['mine'],
    n: ['x'],
    ok: false,
    h: 'kept',
  });
  assert.equal(
    schemaOf(form([{ key: 'k', type: 'string', options: [{ value: 'a', label: 'A' }], custom: true }])).properties.k_custom.title,
    'k (other)',
  );
  assert.deepEqual(answerOf(form(FIELDS.slice(0, 2)), { q: 'r', q_custom: '  ', m: ['x'], m_custom: 'y' }), { q: 'r', m: ['x', 'y'] });
  const { context, answered } = questionContext();
  context.cancel();
  context.defer(() => {});
  assert.equal(context.respond({ a: 1 }).status, 'written');
  assert.equal(context.respond({}).status, 'retired');
  return answered.then((r: unknown) => assert.deepEqual(r, { a: 1 }));
});

test('permissions go to the chat and back, a sub-agent’s marked as its', async (t) => {
  let outcome: any = { outcome: { outcome: 'selected', optionId: 'always' } };
  const made = await openedAgent(t, {
    answer: () => {
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  });
  const { serve, asked, id } = made;
  serve.emit(
    { type: 'session.tool.input.started', data: { sessionID: id, id: 'c', name: 'shell' } },
    { type: 'session.tool.called', data: { sessionID: id, id: 'c', input: { command: 'rm x' } } },
    { type: 'permission.asked', data: { sessionID: id, id: 'per_1', action: 'shell', resources: [], source: { type: 'tool', id: 'c' } } },
    { type: 'permission.asked', data: { sessionID: id, id: 'per_1', action: 'shell' } },
  );
  await waitFor(() => serve.called('permission.reply').length === 1);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].params.toolCall.title, 'rm x');
  assert.deepEqual(
    asked[0].params.options.map((o: any) => o.optionId),
    ['once', 'always', 'reject'],
  );
  assert.deepEqual(serve.called('permission.reply')[0].body, { decision: 'always' });
  serve.emit({ type: 'session.created', data: { sessionID: 'kid', parentID: id, title: 'look' } });
  outcome = { outcome: { outcome: 'cancelled' } };
  serve.emit({ type: 'permission.asked', data: { sessionID: 'kid', id: 'per_2', action: 'edit', source: { id: 'nope' } } });
  await waitFor(() => serve.called('permission.reply').length === 2);
  assert.match(asked[1].params.toolCall.title, /^look: /);
  assert.equal(asked[1].params.toolCall.toolCallId, 'kid:per_2');
  assert.equal(serve.called('permission.reply')[1].body.decision, 'reject');
  assert.equal(serve.called('permission.reply')[1].params.sessionID, 'kid');
  outcome = new Error('gone');
  serve.routes['permission.reply'] = () => {
    throw new Refuse(404);
  };
  serve.emit({ type: 'session.created', data: { sessionID: 'quiet', parentID: 'kid' } });
  serve.emit({ type: 'permission.asked', data: { sessionID: 'quiet', id: 'per_3', action: 'edit' } });
  await waitFor(() => serve.called('permission.reply').length === 3);
  assert.equal(serve.called('permission.reply')[2].body.decision, 'reject');
});

test('a question goes to the chat’s form and its answer back; one it can’t show, or answer, is declined', async (t) => {
  const answers: any[] = [{ action: 'accept', content: { q: 'b' } }, { action: 'decline' }, { action: 'accept' }, 'throws', 'waits'];
  let held: any;
  const made = await openedAgent(t, {
    answer: (_m, _p, context: any) => {
      const next = answers.shift();
      if (next === 'throws') throw new Error('unsupported');
      const reply = context.defer(() => {});
      if (next === 'waits') held = context;
      else context.respond(next);
      return reply;
    },
  });
  const { serve, asked, id } = made;
  const ask = (n: number, extra: any = {}) =>
    serve.emit({
      type: 'form.created',
      data: {
        form: form([{ key: 'q', type: 'string', options: [{ value: 'b', label: 'B' }] }], { id: `frm_${n}`, sessionID: id, ...extra }),
      },
    });
  ask(1, { metadata: { kind: 'question', tool: { id: 'call' } } });
  await waitFor(() => serve.called('form.reply').length === 1);
  assert.deepEqual(serve.called('form.reply')[0].body, { answer: { q: 'b' } });
  assert.equal(asked[0].params.toolCallId, 'call');
  assert.equal(asked[0].params.mode, 'form');
  ask(1);
  ask(2);
  await waitFor(() => serve.called('form.cancel').length === 1);
  serve.routes['form.reply'] = () => {
    throw new Refuse(409);
  };
  ask(3);
  await waitFor(() => serve.called('form.cancel').length === 2);
  serve.routes['form.cancel'] = () => {
    throw new Refuse(404);
  };
  ask(4);
  await waitFor(() => serve.called('form.cancel').length === 3);
  // settled elsewhere: the card is cancelled and nothing is sent back
  serve.emit({ type: 'session.created', data: { sessionID: 'kid', parentID: id, title: 'look' } });
  serve.emit({
    type: 'form.created',
    data: {
      form: form([{ key: 'q', type: 'boolean' }], { id: 'frm_5', sessionID: 'kid', metadata: { kind: 'question', tool: { id: 't' } } }),
    },
  });
  await waitFor(() => held);
  assert.equal(asked.at(-1)!.params.message, 'look: Questions');
  assert.equal(asked.at(-1)!.params.toolCallId, 'kid:t');
  serve.emit(
    { type: 'form.cancelled', data: { sessionID: 'kid', id: 'frm_5' } },
    { type: 'form.replied', data: { sessionID: id, id: 'none' } },
  );
  await waitFor(() => made.session.forms.size === 0);
  assert.deepEqual([serve.called('form.reply').length, serve.called('form.cancel').length], [2, 3]);
  const mute = await openedAgent(t, { forms: false });
  mute.serve.emit({ type: 'form.created', data: { form: form([{ key: 'q', type: 'boolean' }], { sessionID: mute.id }) } });
  await waitFor(() => mute.serve.called('form.cancel').length === 1);
  assert.equal(mute.asked.length, 0);
});

test('an ask from an unheard-of sub-agent finds its chat by its parents; a settled ask takes its card back', async (t) => {
  const withdrawn: string[] = [];
  const made = await openedAgent(t, {
    answer: (method, params, context: any) => {
      if (method === 'elicitation/create') {
        const reply = context.defer(() => {});
        context.respond({ action: 'decline' });
        return reply;
      }
      if (params.toolCall.toolCallId !== 'per_hold') return { outcome: { outcome: 'selected', optionId: 'once' } };
      return context.withdrawn.then(() => {
        withdrawn.push('per_hold');
        return { outcome: { outcome: 'cancelled' } };
      });
    },
  });
  const { serve, id, asked } = made;
  const parents: Record<string, string | undefined> = { deep: 'mid', mid: id, other: 'root', root: undefined, loop: 'loop' };
  serve.routes['session.get'] = (c) => {
    if (c.params.sessionID === 'broken') throw new Refuse(404);
    return { data: { id: c.params.sessionID, parentID: parents[c.params.sessionID] } };
  };
  serve.emit(
    { type: 'permission.asked', data: { sessionID: 'other', id: 'per_o', action: 'shell' } },
    { type: 'permission.asked', data: { sessionID: 'loop', id: 'per_l', action: 'shell' } },
    { type: 'permission.asked', data: { sessionID: 'broken', id: 'per_b', action: 'shell' } },
    { type: 'permission.asked', data: { sessionID: 'deep', id: 'per_d', action: 'shell' } },
  );
  await waitFor(() => serve.called('permission.reply').length === 1);
  assert.equal(asked.length, 1);
  assert.equal(made.session.children.get('deep').depth, 2);
  parents.late = id;
  serve.emit({ type: 'form.created', data: { form: form([{ key: 'q', type: 'boolean' }], { sessionID: 'late' }) } });
  await waitFor(() => serve.called('form.cancel').length === 1);
  serve.emit({ type: 'permission.asked', data: { sessionID: id, id: 'per_hold', action: 'shell' } });
  await waitFor(() => asked.length === 3);
  serve.emit(
    { type: 'permission.replied', data: { sessionID: id, requestID: 'per_hold' } },
    { type: 'permission.replied', data: { sessionID: id, requestID: 'none' } },
  );
  await waitFor(() => withdrawn.length === 1);
});
