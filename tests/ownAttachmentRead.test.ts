// An agent reading a file this chat's own sent message kept (a pasted text, a sent picture) is answered without a permission card, for Claude Code and ACP agents alike; another chat's file, a folder, a link out of the folder and any other read still ask.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { allOwnAttachments } = require('../electron/platform/ownAttachmentRead.cjs');
const { createChatPictures } = require('../electron/platform/chatPictures.cjs');
const claude = require('../electron/harness/claude/permissionReplies.cjs');
const acp = require('../electron/harness/acp/permission.cjs');
const { apartSetters } = require('../electron/harness/claude/isolation.cjs');

/** A keeper over a scratch folder, with a text kept for chat "a" and one for chat "b". */
async function kept() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-att-')));
  const pictures = createChatPictures({ root: () => path.join(dir, 'chat-pictures'), pasted: () => true });
  const make = async (chat: string, name: string) => {
    const src = path.join(dir, `${chat}-${name}`);
    fs.writeFileSync(src, `text of ${chat}`);
    return (await pictures.keep(chat, [{ kind: 'file', path: src }]))[0].path as string;
  };
  return {
    dir,
    pictures,
    a: await make('a', 'pasted-text.txt'),
    b: await make('b', 'pasted-text.txt'),
    done: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("a chat's own file and a fork's parent's file are its own; another chat's file, a folder, a link out and a missing file are not", async () => {
  const k = await kept();
  try {
    const { pictures } = k;
    assert.equal(await pictures.owns('a', ['a'], k.a), true, 'its own file');
    assert.equal(await pictures.owns('a', ['a'], k.b), false, "another chat's file");
    assert.equal(await pictures.owns('a', ['a'], path.dirname(k.a)), false, 'a folder');
    assert.equal(await pictures.owns('a', ['a'], path.join(k.dir, 'chat-pictures')), false, 'the root folder');
    assert.equal(await pictures.owns('a', ['a'], path.join(path.dirname(k.a), 'missing.txt')), false);
    assert.equal(await pictures.owns('a', ['a'], 'relative/pasted-text.txt'), false);
    assert.equal(await pictures.owns('a', ['a'], undefined as any), false);
    // a link inside its folder to a file outside, or to another chat's file
    const outside = path.join(k.dir, 'secret.txt');
    fs.writeFileSync(outside, 'secret');
    const link = path.join(path.dirname(k.a), 'link.txt');
    fs.symlinkSync(outside, link);
    assert.equal(await pictures.owns('a', ['a'], link), false, 'a link out of the folder');
    const toOther = path.join(path.dirname(k.a), 'other.txt');
    fs.symlinkSync(k.b, toOther);
    assert.equal(await pictures.owns('a', ['a'], toOther), false, "a link to another chat's file");
    // a fork of chat b (native id fork-1) reads b's file; a fork of nothing does not
    assert.equal(await pictures.owns('c', ['fork-1'], k.b), false, 'not a fork yet');
    await pictures.share('b', 'fork-1');
    assert.equal(await pictures.owns('c', ['c', 'fork-1'], k.b), true, "the parent's file");
    assert.equal(await pictures.owns('c', ['c', 'fork-1'], k.a), false, "an unrelated chat's file");
    assert.equal(await pictures.owns('c', ['c', 'fork-2'], k.b), false, "another fork's");
    // a root that is not made yet owns nothing
    const none = createChatPictures({ root: () => path.join(k.dir, 'none') });
    assert.equal(await none.owns('a', ['a'], k.a), false);
  } finally {
    k.done();
  }
});

test("every file must be the chat's own, an empty or non-text list is not, and a failing keeper is a no", async () => {
  const yes = async () => true;
  assert.equal(await allOwnAttachments(yes, ['/a', '/b']), true);
  assert.equal(await allOwnAttachments(async (f: string) => f === '/a', ['/a', '/b']), false);
  assert.equal(await allOwnAttachments(yes, []), false);
  assert.equal(await allOwnAttachments(yes, [undefined]), false);
  assert.equal(
    await allOwnAttachments(() => {
      throw new Error('disk');
    }, ['/a']),
    false,
  );
});

test("Claude Code: a Read of this chat's file is allowed without a card; other reads, tools and MoPilot's own tools are as before", async () => {
  const input = { file_path: '/data/a.txt' };
  let asked = 0;
  const ask = () => (asked++, 'card');
  const own = async (_chat: string, _ids: string[], f: string) => f === '/data/a.txt';
  const st = () => ({ ownAttachment: own });
  const s = (sageTools?: Set<string>) => ({ sageTools, chatId: 'c' });
  assert.deepEqual(await claude.answerOrAsk(st(), s(), 'k', 'Read', input, ask), { behavior: 'allow', updatedInput: input });
  assert.equal(asked, 0);
  assert.equal(await claude.answerOrAsk(st(), s(), 'k', 'Read', { file_path: '/etc/hosts' }, ask), 'card');
  assert.equal(await claude.answerOrAsk(st(), s(), 'k', 'Read', undefined, ask), 'card');
  assert.equal(await claude.answerOrAsk(st(), s(), 'k', 'Write', input, ask), 'card', 'only reading is granted');
  const tools = new Set(['mcp__sage__x']);
  assert.deepEqual(await claude.answerOrAsk(st(), s(tools), 'k', 'mcp__sage__x', { a: 1 }, ask), {
    behavior: 'allow',
    updatedInput: { a: 1 },
  });
  assert.equal(await claude.answerOrAsk(st(), s(tools), 'k', 'Read', { file_path: '/etc/hosts' }, ask), 'card');
});

test('the app wires the keeper into Claude Code and the ACP host; a fresh state answers no', async () => {
  const fresh = require('../electron/harness/claude/state.cjs').createState();
  assert.equal(await fresh.ownAttachment('a', ['a'], '/x'), false);
  const state: any = {};
  const setters = apartSetters(state);
  const k = await kept();
  try {
    const { wireChatPictures } = require('../electron/app/chatPicturesWiring.cjs');
    const live: any = {
      controller: { chatOf: (key: string) => (key === 'acp-key' ? 'a' : key) },
      chats: { records: new Map() },
      codex: {},
      chatDeletion: {},
      acpHost: {},
    };
    require('../electron/session/hookChain.cjs');
    wireChatPictures({ live, userData: k.dir, claude: setters });
    assert.equal(await state.ownAttachment('a', ['a'], k.a), true);
    assert.equal(await state.ownAttachment('a', ['a'], k.b), false);
    assert.equal(await live.acpHost.ownAttachment('acp-key', k.a), true);
    assert.equal(await live.acpHost.ownAttachment('acp-key', k.b), false);
    assert.equal(await live.acpHost.ownAttachment('b', k.b), true, 'a key that names no chat is the chat');
  } finally {
    k.done();
  }
});

function acpAsk(chat: any, toolCall: any, host: any = {}) {
  const events: any[] = [];
  const h = {
    quirksOf: () => null,
    unattended() {},
    perms: new Map(),
    permSeq: 0,
    items: {},
    emitEvent: (e: any) => events.push(e),
    ...host,
  };
  const options = [
    { optionId: 'yes', kind: 'allow_once', name: 'Allow' },
    { optionId: 'no', kind: 'reject_once', name: 'Reject' },
  ];
  const answer = acp.requestPermission(h, { serverName: 'sage', prompting: { turnId: 't' }, key: 'k', ...chat }, { toolCall, options });
  return { answer, events };
}

test("an ACP agent reading this chat's file is allowed once without a card; any other read, a write and MoMo's isolated chat are not", async () => {
  const read = (p: string[]) => ({ kind: 'read', locations: p.map((path) => ({ path })) });
  const host = { ownAttachment: async (key: string, f: string) => key === 'k' && f === '/data/a.txt' };
  const ok = acpAsk({}, read(['/data/a.txt']), host);
  assert.deepEqual(await ok.answer, { outcome: { outcome: 'selected', optionId: 'yes' } });
  assert.deepEqual(ok.events, []);
  for (const toolCall of [
    read(['/etc/hosts']),
    read(['/data/a.txt', '/etc/hosts']),
    { kind: 'edit', locations: [{ path: '/data/a.txt' }] },
    { kind: 'read' },
  ]) {
    const asked = acpAsk({}, toolCall, host);
    await new Promise((r) => setImmediate(r));
    assert.equal(asked.events[0]?.kind, 'permission');
  }
  // a host with no keeper (a machine's Host) asks as before
  const none = acpAsk({}, read(['/data/a.txt']));
  await new Promise((r) => setImmediate(r));
  assert.equal(none.events[0]?.kind, 'permission');
  const isolated = acpAsk({ isolated: true }, read(['/data/a.txt']), host);
  assert.notEqual((await isolated.answer)?.outcome?.optionId, 'yes');
  // an agent that gives no allow option still gets the card
  const events: any[] = [];
  const h = {
    quirksOf: () => null,
    unattended() {},
    perms: new Map(),
    permSeq: 0,
    items: {},
    emitEvent: (e: any) => events.push(e),
    ownAttachment: async () => true,
  };
  void acp.requestPermission(
    h,
    { serverName: 'sage', prompting: { turnId: 't' }, key: 'k' },
    { toolCall: read(['/data/a.txt']), options: [] },
  );
  assert.equal(events[0]?.kind, 'permission');
});
