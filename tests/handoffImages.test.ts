// shared/handoffImages.mjs and where the earlier pictures a switch sends again are used: the model gets them (Claude Code, Codex, an ACP
// agent), and the user's own message, a reload, a retry's draft, the phone's wire and the next handoff never show them as the user's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { withoutImagesMark, handoffImageCount, withoutHandoffImages, handoffImageAttachments } from '../shared/handoffImages.mjs';
import { composeHandoffWithReceipt, handoffBudget, imagesThatFit, IMAGE_TOKENS, estimateTokens } from '../shared/handoff.mjs';
import { imagesOf, historyImages } from '../shared/handoffTurns.mjs';
import { messageOf } from '../src/store/failedTurnRetry.ts';

const require = createRequire(import.meta.url);
const { claudeTurnInput } = require('../electron/harness/claude/turnStart.cjs');
const { turnParams } = require('../electron/harness/codexParams.cjs');
const { AcpTurns } = require('../electron/harness/acpTurns.cjs');
const { phoneMessageItems } = require('../electron/app/phoneMessageItems.cjs');
const { withHandoff } = require('../electron/harness/claude/forgottenSession.cjs');

const record = (n: number) => `<sage-handoff from="Codex" mode="auto"${n ? ` images="${n}"` : ''}>\nrecord\n</sage-handoff>`;
const message = (n: number, own: object[] = [], again: object[] = []) => [
  { type: 'text', text: `${record(n)}\n\nlook at this` },
  ...own,
  ...again,
];
const pic = (path: string) => ({ type: 'localImage', path });

test('the mark says how many of the last pictures of a message went again; none, or a message without a record, leaves it whole', () => {
  const own = [pic('/own.png')];
  const again = [pic('/a.png'), { type: 'image', url: 'data:image/png;base64,AA' }];
  assert.equal(handoffImageCount(message(2, own, again)), 2);
  assert.deepEqual(withoutHandoffImages(message(2, own, again)), message(2, own));
  assert.deepEqual(
    withoutHandoffImages(message(2, own, again)).map((c: any) => c.path ?? c.type),
    ['text', '/own.png'],
  );
  const whole = message(0, own, again);
  assert.equal(withoutHandoffImages(whole), whole);
  assert.equal(handoffImageCount('nope'), 0);
  assert.equal(handoffImageCount([{ type: 'localImage', path: '/x' }]), 0);
  // a mark larger than the pictures there are takes only those there are
  assert.deepEqual(
    withoutHandoffImages(message(5, [], [pic('/a.png')])).filter((c: any) => c.type !== 'text'),
    [],
  );
  assert.equal(withoutImagesMark(record(2)), record(0));
  assert.equal(withoutImagesMark(null), null);
});

test('the options name the pictures for the model alone: paths only, nothing else becomes one', () => {
  assert.deepEqual(handoffImageAttachments({ handoffImages: ['/p/a.png', '', 7, '/p/b.png'] }), [
    { kind: 'image', path: '/p/a.png', name: 'a.png' },
    { kind: 'image', path: '/p/b.png', name: 'b.png' },
  ]);
  assert.deepEqual(handoffImageAttachments({}), []);
  assert.deepEqual(handoffImageAttachments(null), []);
});

test('Claude Code: the pictures go in the message input beside the user’s own, which the window shows unchanged', () => {
  const item = {
    text: 'hi',
    attachments: [{ kind: 'image', path: '/own.png', previewUrl: 'x' }],
    opts: { prefix: record(1), handoffImages: ['/p/a.png'] },
  };
  const { content } = claudeTurnInput(item, 'c1');
  assert.deepEqual(
    content.attachments.map((a: any) => a.path),
    ['/own.png', '/p/a.png'],
  );
  assert.equal(content.prefix, record(1));
  assert.deepEqual(
    item.attachments.map((a) => a.path),
    ['/own.png'],
    "the item's own attachments, which turnStarting shows, are not touched",
  );
  assert.deepEqual(claudeTurnInput({ text: 'x', opts: {} }, 'c').content.attachments, []);
});

test('Codex: the turn input holds the pictures after the user’s own', () => {
  const params = turnParams(
    't',
    'c',
    { text: 'hi', attachments: [{ kind: 'image', path: '/own.png' }], opts: { handoffImages: ['/p/a.png'] } },
    {},
    '/w',
  );
  assert.deepEqual(
    params.input.filter((c: any) => c.type === 'localImage').map((c: any) => c.path),
    ['/own.png', '/p/a.png'],
  );
});

test('an ACP agent: the prompt blocks hold the pictures, the user’s message and the event the window draws do not', async () => {
  const sent: any[] = [];
  const events: any[] = [];
  const turns = new AcpTurns({
    send: async (_c: string, _k: string, payload: any) => (sent.push(payload), { turnId: 't' }),
    rename: () => {},
    readImage: async (p: string) => `data:image/png;base64,${Buffer.from(p).toString('base64')}`,
    emit: (e: any) => (events.push(e), true),
    home: '/h',
  });
  const key = 'acp:kimi:k1';
  await turns.startTurn(
    'c',
    { kind: 'acp:kimi', id: 'k1', instance: null, key },
    { id: 'i1', text: 'hi', attachments: [], opts: { prefix: record(1), handoffImages: ['/p/a.png'] } },
    null,
  );
  assert.equal(sent[0].blocks.filter((b: any) => b.type === 'image').length, 1);
  assert.deepEqual(events.find((e) => e.kind === 'turnStarting').attachments, []);
  assert.deepEqual(sent[0].display, [{ type: 'text', text: 'hi', text_elements: [] }]);
});

test('a retry’s draft, the prompt history and the phone’s wire leave the pictures out; the next handoff does not count them as the user’s', () => {
  const content = message(1, [pic('/own.png')], [pic('/a.png')]);
  const draft = messageOf([{ type: 'userMessage', content } as any]);
  assert.deepEqual(
    draft?.attachments.map((a) => a.path),
    ['/own.png'],
  );
  const wire = phoneMessageItems([{ type: 'userMessage', id: 'u', content }], 't');
  assert.equal(wire[0].content.filter((c: any) => c.type === 'image').length, 1);
  assert.deepEqual(imagesOf({ content } as any), [{ path: '/own.png' }]);
  assert.deepEqual(historyImages([{ items: [{ type: 'userMessage', content }] }] as any, 4), [{ n: 4, path: '/own.png' }]);
});

test('a restarted Claude session that must carry the switch’s record again says no pictures came with it', () => {
  const stored = record(2);
  const adapter: any = { sessions: new Map([['k', { fresh: true }]]), handoffOf: () => stored };
  assert.equal(withHandoff(adapter, 'c', 'k', { opts: {} }).opts.prefix, record(0));
  assert.equal(withHandoff(adapter, 'c', 'k', { opts: { handoffImages: ['/a.png'] } }).opts.prefix, stored);
  // a message that already carries the record, marked or not, is left as it is
  const carried = { opts: { prefix: stored } };
  assert.equal(withHandoff(adapter, 'c', 'k', carried), carried);
});

test('the record says pictures are coming, and each takes a fixed share of the budget', () => {
  const base = {
    from: 'codex',
    fromModel: 'gpt',
    mode: 'auto',
    since: 0,
    targetModel: 'opus',
    note: null,
    workspace: '## Workspace\nDirectory: /w',
    window: 20_000,
  } as const;
  const turns = Array.from({ length: 80 }, (_, i) => ({
    id: `t${i}`,
    items: [
      { type: 'userMessage', content: [{ type: 'text', text: `ask ${i} ${'q '.repeat(100)}` }] },
      { type: 'agentMessage', text: `reply ${i} ${'r '.repeat(200)}` },
    ],
  }));
  const without = composeHandoffWithReceipt({ ...base, turns } as never);
  const with3 = composeHandoffWithReceipt({ ...base, turns, images: 3 } as never);
  assert.match(with3.text, /^<sage-handoff from="Codex" mode="auto" images="3">/);
  assert.match(with3.text, /3 pictures from earlier in this conversation are attached to the user's message below/);
  assert.doesNotMatch(without.text, /images=/);
  assert.ok(estimateTokens(without.text) <= handoffBudget('opus', 20_000));
  assert.ok(estimateTokens(with3.text) <= handoffBudget('opus', 20_000) - 3 * IMAGE_TOKENS, 'the pictures’ cost is out of the cap');
  assert.ok(with3.receipt.full + with3.receipt.shortened < without.receipt.full + without.receipt.shortened + 1);
  assert.match(
    composeHandoffWithReceipt({ ...base, turns: turns.slice(0, 1), images: 1 } as never).text,
    /A picture from earlier .* is attached .* did not just send it\./,
  );
  // a small window carries fewer pictures than asked: at most a quarter of its budget
  assert.equal(imagesThatFit('opus', 20_000), 1);
  assert.equal(imagesThatFit('opus', 4_000), 0);
  assert.equal(imagesThatFit('opus', null, 'claude'), 13);
});
