// Which harnesses you use, for Accounts & billing's provider order (src/components/pages/settings/providerUse.ts): the
// harness you actually chose for new chats and each harness's newest chat activity, MoMo's and the bots' chats left
// out, worked out again only when the chats, their switches or which are MoMo's or a bot's change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, stubStore } from './support/stubs.ts';
import { render } from './support/pages-kit.ts';

const { createElement: h, act } = await import('react');
const store = fakeStore<any>({ prefs: { newChatDefault: null }, threads: {}, segments: {}, momoChats: {}, botChats: {}, kinds: {} });
// each chat's harness: the fake state's `kinds` names it (the real chatKind reads the chat's current session)
let kindCalls = 0;
stubStore({
  useStore: store.useStore,
  chatKind: (id: string, s: any) => (kindCalls++, s.kinds[id] ?? 'codex'),
});

const { lastUseByKind, useHarnessUse } = await import('../src/components/pages/settings/providerUse.ts');

test("each harness's last use is its newest chat's activity: the last turn edge seen here, else the last write", () => {
  const threads = {
    a: { updatedAt: 10 },
    b: { updatedAt: 5, recencyAt: 30 },
    c: { updatedAt: 50, turnEdgeAt: 20 },
    d: { updatedAt: 7 },
    own: { updatedAt: 99 },
  };
  const kinds: Record<string, string> = { a: 'codex', b: 'codex', c: 'acp:antigravity', d: 'claude', own: 'acp:opencode' };
  // an assistant's chat (`own`) counts for no harness
  assert.deepEqual(
    lastUseByKind(
      threads,
      (id) => kinds[id],
      (id) => id === 'own',
    ),
    { codex: 30, 'acp:antigravity': 20, claude: 7 },
  );
  assert.deepEqual(
    lastUseByKind(
      {},
      () => 'codex',
      () => false,
    ),
    {},
  );
});

test('the hook gives the chosen default (null until one is) and the last uses, reading the chats again only when they change', async () => {
  const seen: any[] = [];
  const Probe = () => {
    const use = useHarnessUse();
    seen.push(use);
    return h('i', null, JSON.stringify(use));
  };
  const v = await render(h(Probe));
  // nobody has chosen a default yet: no secret favorite to bias Accounts & billing's provider order
  assert.deepEqual(seen.at(-1), { favorite: null, lastAt: {} });
  await act(async () => store.setState({ threads: { x: { updatedAt: 40 }, y: { updatedAt: 60 } }, kinds: { y: 'acp:opencode' } }));
  assert.deepEqual(seen.at(-1), { favorite: null, lastAt: { codex: 40, 'acp:opencode': 60 } });
  // a change elsewhere in the store reads no chat, and the same last uses render nothing new
  const calls = kindCalls;
  const renders = seen.length;
  await act(async () => store.setState({ unrelated: 1 }));
  assert.equal(kindCalls, calls);
  assert.equal(seen.length, renders);
  // chats written again with the same newest uses: read again, and still nothing new to render
  await act(async () => store.setState((s: any) => ({ threads: { ...s.threads } })));
  assert.ok(kindCalls > calls);
  assert.equal(seen.length, renders);
  // a chat with newer activity: its harness's last use moves
  await act(async () => store.setState((s: any) => ({ threads: { ...s.threads, x: { updatedAt: 41 } } })));
  assert.deepEqual(seen.at(-1).lastAt, { codex: 41, 'acp:opencode': 60 });
  // choosing a default (Settings, the account menu, Welcome) sets prefs.newChatDefault: now there is a favorite
  await act(async () => store.setState({ prefs: { newChatDefault: { harness: 'acp:opencode', model: null, effort: null } } }));
  assert.equal(seen.at(-1).favorite, 'acp:opencode');
  await v.unmount();
});

test("MoMo's and the bots' chats, and later sessions of them, count for no harness; a change to which ones are reads again", async () => {
  store.setState({
    threads: { mine: { updatedAt: 10 }, momo: { updatedAt: 90 }, bot: { updatedAt: 80 }, later: { updatedAt: 70 } },
    kinds: { mine: 'claude', momo: 'codex', bot: 'acp:opencode', later: 'acp:gemini' },
    segments: { momo: [{ nativeId: 'momo' }, { nativeId: 'later' }] },
    momoChats: {},
    botChats: {},
  });
  let last: any = null;
  const Probe = () => {
    last = useHarnessUse().lastAt;
    return null;
  };
  const v = await render(h(Probe));
  assert.deepEqual(last, { claude: 10, codex: 90, 'acp:opencode': 80, 'acp:gemini': 70 });
  // MoMo's chat and its later session (a harness switch) leave
  await act(async () => store.setState({ momoChats: { momo: 'main' } }));
  assert.deepEqual(last, { claude: 10, 'acp:opencode': 80 });
  // a bot's chat leaves too
  await act(async () => store.setState({ botChats: { bot: 'b1' } }));
  assert.deepEqual(last, { claude: 10 });
  // the switch undone: the later session is a chat of its own again
  await act(async () => store.setState({ segments: {} }));
  assert.deepEqual(last, { claude: 10, 'acp:gemini': 70 });
  await v.unmount();
});
