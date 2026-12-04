// The ACP turn start in main (electron/harness/acpTurns.cjs): the prompt as content blocks, the
// events a window follows, the folder a new session starts in, and the title from the first words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { AcpTurns, acpBlocks } = require('../electron/harness/acpTurns.cjs');

const KEY = 'acp:kimi:k1';
const ref = { kind: 'acp:kimi', id: 'k1', instance: null, key: KEY };

function setup(
  o: {
    named?: boolean;
    fail?: string;
    steers?: boolean;
    steer?: (key: string, blocks: any[]) => any;
    turnCheck?: (chatId: string) => () => void;
  } = {},
) {
  const events: [any, any][] = [];
  const sent: any[] = [];
  const renamed: any[] = [];
  const steered: { key: string; blocks: any[] }[] = [];
  const turns = new AcpTurns({
    send: async (chatId: string, key: string, payload: any, meta: any) => {
      if (o.fail) throw new Error(o.fail);
      sent.push({ chatId, key, payload, meta });
      return { turnId: `at-${meta.uuid}` };
    },
    rename: (key: string, name: string) => void renamed.push([key, name]),
    named: () => !!o.named,
    readImage: async (p: string) => (p === '/pic.png' ? 'data:image/png;base64,QUJD' : null),
    emit: (e: any, t?: any) => (events.push([e, t]), true),
    home: '/home/me',
    turnCheck: o.turnCheck,
    steers: () => o.steers ?? false,
    steerTo: async (key: string, blocks: any[]) => {
      steered.push({ key, blocks });
      return o.steer ? o.steer(key, blocks) : { outcome: 'injected' };
    },
  });
  return { turns, events, sent, renamed, steered };
}

test('the prompt is the text, then images, then files as resource links', async () => {
  const blocks = await acpBlocks(
    'look',
    [
      { kind: 'skill', name: 'review', path: '/s' },
      { kind: 'selection', text: 'chosen' },
      { kind: 'image', path: '/pic.png', name: 'pic.png' },
      { kind: 'image', path: '/gone.png', name: 'gone.png' },
      { kind: 'file', path: '/a/b.txt', name: 'b.txt' },
    ],
    async (p: string) => (p === '/pic.png' ? 'data:image/png;base64,QUJD' : null),
  );
  assert.equal(blocks[0].type, 'text');
  assert.match(blocks[0].text, /^\/review /);
  assert.match(blocks[0].text, /chosen/);
  assert.match(blocks[0].text, /look/);
  assert.deepEqual(blocks.slice(1), [
    { type: 'image', mimeType: 'image/png', data: 'QUJD' },
    { type: 'resource_link', uri: 'file:///a/b.txt', name: 'b.txt' },
  ]);
});

test("a message steers into the prompt that is running, with its own blocks and the user's item", async () => {
  const t = setup({ steers: true });
  const r = await t.turns.steer(
    KEY,
    ref,
    { id: 's1', text: 'and check the flash', attachments: [{ kind: 'file', path: '/a/b.txt', name: 'b.txt' }], opts: { human: true } },
    4,
  );
  assert.deepEqual(r, { started: true });
  assert.deepEqual(t.steered, [
    {
      key: KEY,
      blocks: [
        { type: 'text', text: 'and check the flash' },
        { type: 'resource_link', uri: 'file:///a/b.txt', name: 'b.txt' },
      ],
    },
  ]);
  const [event, target] = t.events.at(-1)!;
  assert.equal(event.kind, 'steered');
  assert.equal(event.key, KEY);
  assert.equal(event.chatId, KEY);
  assert.equal(target, undefined, 'broadcast: a targeted event is never translated into the message');
  assert.deepEqual(event.user.content, [
    { type: 'text', text: 'and check the flash', text_elements: [] },
    { type: 'mention', name: 'b.txt', path: '/a/b.txt' },
  ]);
  assert.equal(event.user.id, `u-${event.user.clientId}`);
  assert.equal(t.sent.length, 0, 'no prompt is started for a steer');
  // a window that cannot be told does not turn a delivered steer into one to send again
  const throwing = setup({ steers: true });
  throwing.turns.emit = () => {
    throw new Error('window gone');
  };
  assert.deepEqual(await throwing.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [] }, null), { started: true });
});

test('a steered message is drawn in the running turn of the open windows, whichever window sent it', async () => {
  const { acpSender } = require('../electron/harness/items/acp.cjs');
  for (const origin of [null, 4]) {
    const heard: [string, any, any][] = [];
    const live = { controller: { chatOf: () => KEY, nativeOf: () => KEY } };
    const { send, items } = acpSender(live, (channel: string, event: any, target: any) => (heard.push([channel, event, target]), true));
    send({ key: KEY, kind: 'turnStart', turnId: 't', user: null });
    const turns = new AcpTurns({ emit: send, steers: () => true, steerTo: async () => ({ outcome: 'injected' }) });
    assert.deepEqual(await turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [] }, origin), { started: true });
    const drawn = heard.filter(([, e]) => e.method === 'item/completed' && e.params.item.type === 'userMessage');
    assert.deepEqual(
      drawn.map(([channel, e, target]) => [channel, e.params.turnId, e.params.item.content[0].text, target]),
      [['acp:items', 't', 'also', undefined]],
    );
    items.get(KEY).close();
  }
});

test('without its steering extension, or once the turn ended, a message is left for the queue', async () => {
  const off = setup();
  assert.equal((await off.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [], opts: {} }, null)).started, false);
  assert.deepEqual([off.steered.length, off.events.length], [0, 0], 'nothing is sent or shown as steered');
  const ended = setup({ steers: true, steer: () => ({ outcome: 'promptRequired', reason: 'noRunningTurn' }) });
  const r = await ended.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [], opts: {} }, null);
  assert.equal(r.started, false);
  assert.match(r.error!, /turn ended/);
  assert.deepEqual([ended.steered.length, ended.events.length], [1, 0]);
  const unsupported = setup({ steers: true, steer: () => ({ outcome: 'promptRequired' }) });
  assert.deepEqual(await unsupported.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [], opts: {} }, null), {
    started: false,
  });
  assert.equal((await new AcpTurns({ steers: () => true }).steer(KEY, ref, { id: 's1', text: 'x', attachments: [] })).started, false);
  // an item with no text or attachment list still steers as its empty message
  const bare = setup({ steers: true });
  assert.deepEqual(await bare.turns.steer(KEY, ref, { id: 's1', opts: {} }, null), { started: true });
  assert.deepEqual(bare.steered, [{ key: KEY, blocks: [] }]);
  // a Stop while the steer's images are read keeps the message from going
  const stopped = setup({
    steers: true,
    turnCheck: () => () => {
      throw new Error('stopped');
    },
  });
  assert.deepEqual(await stopped.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [] }, null), {
    started: false,
    error: 'stopped',
  });
  const failed = setup({
    steers: true,
    steer: () => {
      throw new Error('nope');
    },
  });
  assert.deepEqual(await failed.turns.steer(KEY, ref, { id: 's1', text: 'also', attachments: [], opts: {} }, null), {
    started: false,
    error: 'nope',
  });
});

test('the peer steer capability is the chat harness’s, not every ACP harness’s', () => {
  assert.equal(new AcpTurns({ ref: () => ({ kind: 'acp:opencode' }), steers: () => true }).peerCapabilities('c').steer, true);
  assert.equal(new AcpTurns({ ref: () => ({ kind: 'acp:kimi' }), steers: () => false }).peerCapabilities('c').steer, false);
  assert.equal(new AcpTurns({}).peerCapabilities('c').steer, false);
});

test('a file link is a well-formed file URL even when the path has spaces, # or %', async () => {
  const blocks = await acpBlocks('', [{ kind: 'file', path: '/my docs/report#1 50%.txt', name: 'report#1 50%.txt' }], async () => null);
  assert.deepEqual(blocks, [{ type: 'resource_link', uri: 'file:///my%20docs/report%231%2050%25.txt', name: 'report#1 50%.txt' }]);
  // the agent reads back exactly the attached file
  assert.equal(fileURLToPath(blocks[0].uri), '/my docs/report#1 50%.txt');
});

test('peer receipt uses the journal id, target folder and unattended permission metadata', async () => {
  const t = setup();
  t.turns.registerSession(KEY, { cwd: '/target-project' });
  const receipt = await t.turns.startTurn(
    'stable-chat',
    ref,
    { text: 'Peer request', opts: { human: false }, peer: { messageId: 'peer-id', sourceChatId: 'source' } },
    null,
  );
  assert.equal(t.sent[0].meta.uuid, 'peer-id');
  assert.equal(t.sent[0].meta.human, false);
  assert.equal(t.sent[0].payload.cwd, '/target-project');
  assert.deepEqual(receipt, { started: true, turnId: 'at-peer-id', itemId: 'u-peer-id' });
});

test('a turn starts with no window: events to the window it came from, the folder from the chat it created', async () => {
  const t = setup();
  t.turns.registerSession(KEY, { cwd: '/proj' });
  const r = await t.turns.startTurn(KEY, ref, { id: 'q5', text: 'hello there', attachments: [], opts: { human: true } }, 5);
  assert.equal(r.started, true);
  assert.equal(r.turnId, `at-${t.sent[0].meta.uuid}`);
  assert.equal(r.itemId, `u-${t.sent[0].meta.uuid}`);
  assert.equal(t.sent[0].key, KEY);
  assert.equal(t.sent[0].payload.cwd, '/proj');
  assert.deepEqual(t.sent[0].payload.blocks, [{ type: 'text', text: 'hello there' }]);
  assert.deepEqual(t.sent[0].payload.display, [{ type: 'text', text: 'hello there', text_elements: [] }]);
  assert.deepEqual(t.sent[0].meta.human, true);
  const [starting, started] = t.events;
  assert.equal(starting[0].kind, 'turnStarting');
  assert.equal(starting[0].itemId, 'q5', 'the send the window showed early');
  assert.equal(starting[1], 5);
  assert.equal(started[0].kind, 'turnStarted');
  assert.equal(started[0].clientId, starting[0].clientId);
  assert.equal(t.sent[0].meta.uuid, starting[0].clientId);
  // the folder only matters for a session that doesn't exist yet
  await t.turns.startTurn(KEY, ref, { text: 'more', attachments: [], opts: {} }, 5);
  assert.equal(t.sent[1].payload.cwd, '/home/me');
  assert.equal(t.sent[1].payload.config, undefined, 'a message with no model or effort sets none');
});

test("a scheduled run's model and effort go with its message, to be set on the session first", async () => {
  const t = setup();
  await t.turns.startTurn(KEY, ref, { text: 'run', attachments: [], opts: { model: 'opencode/glm-5.3-flash-free' } }, null);
  await t.turns.startTurn(KEY, ref, { text: 'run', attachments: [], opts: { effort: 'high' } }, null);
  assert.deepEqual(t.sent[0].payload.config, { model: 'opencode/glm-5.3-flash-free', effort: undefined });
  assert.deepEqual(t.sent[1].payload.config, { model: undefined, effort: 'high' });
  // what an earlier Auto turn left goes with the next message, to be set back on the session (acp/initialConfig.cjs)
  const restore = { model: { own: 'opencode/big-pickle', applied: 'opencode/glm-5.3-flash-free' } };
  await t.turns.startTurn(KEY, ref, { text: 'run', attachments: [], opts: { autoRestore: restore } }, null);
  assert.deepEqual(t.sent[2].payload.config, { model: undefined, effort: undefined, restore });
});

test("a handoff block goes in front of the text and the message is not the user's own", async () => {
  const t = setup();
  await t.turns.startTurn(KEY, ref, { text: 'go on', attachments: [], opts: { human: true, prefix: '<sage-handoff/>' } }, null);
  assert.equal(t.sent[0].payload.blocks[0].text, '<sage-handoff/>\n\ngo on');
  assert.equal(t.sent[0].meta.human, false);
  assert.equal(t.events[0][1], 'any');
});

test('the first message names the chat unless it has a name; a later segment is not named', async () => {
  const t = setup();
  await t.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  assert.deepEqual(t.renamed, [[KEY, 'fix the build']]);
  assert.equal(t.events.at(-1)![0].kind, 'threadName');
  const u = setup({ named: true });
  await u.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  assert.deepEqual(u.renamed, []);
  const v = setup();
  await v.turns.startTurn('other-chat', ref, { text: 'x', attachments: [], opts: {} }, 1);
  assert.deepEqual(v.renamed, []);
});

test('the name is read from the transcript without blocking; a turn started while it is read leaves naming to the first', async () => {
  const t = setup();
  let reads = 0;
  let release!: (named: boolean) => void;
  t.turns.named = () => (reads++, new Promise<boolean>((r) => (release = r)));
  const first = t.turns.startTurn(KEY, ref, { text: 'first', attachments: [], opts: {} }, 1);
  while (!reads) await new Promise((r) => setImmediate(r));
  assert.deepEqual((await t.turns.startTurn(KEY, ref, { text: 'second', attachments: [], opts: {} }, 1)).started, true);
  release(false);
  await first;
  assert.deepEqual(t.renamed, [[KEY, 'first']], 'named once, by the first message');
  assert.equal(reads, 1);
  // the next turn reads again
  t.turns.named = async () => true;
  await t.turns.startTurn(KEY, ref, { text: 'third', attachments: [], opts: {} }, 1);
  assert.deepEqual(t.renamed, [[KEY, 'first']]);
});

test("the agent's title replaces the first words, unless the user renamed the chat; the turn does not wait for it", async () => {
  // a transcript of title records as main keeps it, read by titleOf
  const titled = (o: { title: () => Promise<string | null>; userRenames?: boolean }) => {
    const t = setup();
    const records: { name: string; auto?: boolean }[] = [];
    const written: string[] = [];
    t.turns.rename = (key: string, name: string, auto?: boolean) => (t.renamed.push([key, name, !!auto]), records.push({ name, auto }));
    t.turns.titleOf = async () => records.at(-1) ?? null;
    t.turns.writeTitle = async (_key: string, text: string) => {
      written.push(text);
      if (o.userRenames) records.push({ name: 'Mine' });
      return o.title();
    };
    return { ...t, written };
  };
  const flush = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  // written: saved as an automatic title, and the window told what it replaces
  const t = titled({ title: async () => 'Build fix' });
  await t.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  await flush();
  assert.deepEqual(t.written, ['fix the build']);
  assert.deepEqual(t.renamed, [
    [KEY, 'fix the build', true],
    [KEY, 'Build fix', true],
  ]);
  assert.deepEqual(t.events.at(-1)![0], { kind: 'threadName', key: KEY, chatId: KEY, name: 'Build fix', provisional: 'fix the build' });
  // renamed by the user while it was written: their name stays
  const u = titled({ title: async () => 'Build fix', userRenames: true });
  await u.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  await flush();
  assert.deepEqual(u.renamed, [[KEY, 'fix the build', true]]);
  // no title (an agent that fails or answers nothing): the first words stay, saved once
  for (const title of [async () => null, async () => Promise.reject(new Error('no session'))]) {
    const v = titled({ title });
    await v.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
    await flush();
    assert.deepEqual(v.renamed, [[KEY, 'fix the build', true]]);
    assert.equal(v.events.filter(([e]) => e.kind === 'threadName').length, 1);
  }
  // a title still being written does not hold the turn's start
  const w = titled({ title: () => new Promise(() => {}) });
  const r = await w.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  assert.equal(r.started, true);
  // a chat that already has a name asks for no title
  const x = titled({ title: async () => 'Build fix' });
  x.turns.named = async () => true;
  await x.turns.startTurn(KEY, ref, { text: 'fix the build', attachments: [], opts: {} }, 1);
  await flush();
  assert.deepEqual(x.written, []);
});

test('a turn that could not start says why, in the words the harness gave', async () => {
  const t = setup({ fail: "Error invoking remote method 'x': Error: Kimi Code can't take images" });
  const r = await t.turns.startTurn(KEY, ref, { text: 'hi', attachments: [], opts: {} }, 2);
  assert.deepEqual(r, { started: false, error: "Kimi Code can't take images" });
  assert.equal(t.events.at(-1)![0].kind, 'turnFailed');
  assert.equal(t.events.at(-1)![0].error, "Kimi Code can't take images");
});

test('a folder that is not absolute is not taken', () => {
  const t = setup();
  t.turns.registerSession(KEY, { cwd: 'relative' });
  assert.equal(t.turns.sessions.get(KEY).cwd, null);
});
