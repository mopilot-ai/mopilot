// The phone's approval card displays the Mac's explicit action target; a direct Host card knows only its own machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const cardPath = '../mobile/src/components/ApprovalCard';
const hostPath = '../mobile/src/remote/hostChat.ts';
const rigPath = './support/phone/host-chat-rig.ts';
const { ApprovalCard } = await import(cardPath);
const { threadCards } = await import(hostPath);
const { rig } = await import(rigPath);

const CARD = {
  id: 'a',
  rev: 1,
  title: 'Run a command?',
  detail: 'npm test',
  choices: [
    { key: 'once', label: 'Allow once' },
    { key: 'deny', label: 'Deny', deny: true },
  ],
};

async function text(card: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ApprovalCard, { card, comment: () => {}, answer: async () => true })));
  await flush();
  const out = host.textContent!;
  await act(async () => root.unmount());
  host.remove();
  return out;
}

test('the line sits under the command; a card without one, or with a value that is no text, has none', async () => {
  assert.match(await text({ ...CARD, runsOn: 'Studio Mac · ~/code/api' }), /npm testStudio Mac · ~\/code\/apiDeny/);
  for (const runsOn of [undefined, '', 4]) assert.match(await text({ ...CARD, runsOn }), /npm testDeny/);
});

const wire = (requestId: string, cardKind: string, chatId = 'c1') => ({
  chatId,
  epoch: 1,
  requestId,
  cardKind,
  summary: { tool: 'Bash', line: 'Run a command' },
  options: [{ optionId: 'allow', name: 'Allow', kind: 'allow' }],
  at: 1,
});

test('cards for the same chat ID on another Host do not show in this Host thread', async () => {
  const r = rig({ pending: [wire('own', 'permission')] });
  r.cards.setPending('other-host', [wire('theirs', 'permission')]);
  const snap = (await r.runtime.request('chat.follow', { chatId: 'c1' })) as any;
  assert.deepEqual(
    snap.session.cards.map((c: { id: string }) => c.id),
    [r.cards.list('k')[0].id],
  );
  const foreign = r.cards.list('other-host')[0].id;
  await assert.rejects(r.runtime.request('card.answer', { chatId: 'c1', cardId: foreign, key: 'allow' }), /no longer available/);
  const own = r.cards.list('k')[0].id;
  await assert.rejects(r.runtime.request('card.answer', { chatId: 'a different chat', cardId: own, key: 'allow' }), /no longer available/);
  assert.deepEqual(r.answers, []);
  r.phones.hostKeyOf = () => null;
  assert.deepEqual(((await r.runtime.request('chat.follow', { chatId: 'c1' })) as any).session.cards, []);
});

test("a machine's own permission card names its machine; a question has no line", () => {
  const shown = [
    { id: '1', hostKey: 'k', card: wire('r1', 'permission'), via: 'direct', state: { kind: 'waiting' } },
    { id: '2', hostKey: 'k', card: wire('r2', 'question'), via: 'direct', state: { kind: 'waiting' } },
  ] as never;
  assert.deepEqual(
    threadCards(shown, 'c1', 'devbox', true).map((c: any) => c.runsOn),
    ['devbox', undefined],
  );
  assert.equal(threadCards(shown, 'c1', 'devbox')[0].runsOn, undefined);
});

for (const on of [false, true])
  test(`with the build flag ${on ? 'on' : 'off'}, a followed machine chat the phone started ${on ? 'says' : 'does not say'} where its card runs`, async (t) => {
    const was = process.env.EXPO_PUBLIC_MOPILOT_CARD_TARGET;
    process.env.EXPO_PUBLIC_MOPILOT_CARD_TARGET = on ? '1' : '';
    t.after(() => {
      process.env.EXPO_PUBLIC_MOPILOT_CARD_TARGET = was;
    });
    const pending: any[] = [];
    const r = rig({ pending });
    const begun = r.kit.begin('claude');
    pending.push(wire('r1', 'permission', begun.chatId));
    await r.kit.start('m1', begun, { text: 'hello', cwd: '/Users/du/api' });
    assert.equal(r.sent[0].cwd, '/Users/du/api', 'the new chat still starts where the user chose');
    const snap: any = await r.runtime.request('chat.follow', { chatId: begun.chatId });
    assert.equal(snap.session.cards[0].runsOn, on ? 'Studio' : undefined, 'the chat cwd is not the approval action cwd');
  });
