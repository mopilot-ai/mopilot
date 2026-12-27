// electron/session/switch.cjs and switchHandoff.cjs: a switch sizes its handoff to the target's window, names what it cut and how
// to read it back (a MoPilot tool, else a file in the chat's folder), sends earlier pictures again, and stores a receipt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
process.env.CODEX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-codex-'));
const { SwitchRunner } = require('../electron/session/switch.cjs');
const { createHandoffHistory } = require('../electron/session/handoffHistory.cjs');
const { tooLargeSaid, basicRecord } = require('../electron/session/switchHandoff.cjs');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-'));
const picture = path.join(folder, 'shot.png');
fs.writeFileSync(picture, 'png');

const turn = (i: number, ask: string, reply: string, content: object[] = []): any => ({
  id: `t${i}`,
  items: [
    { type: 'userMessage', content: [{ type: 'text', text: ask }, ...content] },
    { type: 'agentMessage', text: reply },
  ],
});
const long = (n: number) => Array.from({ length: n }, (_, i) => turn(i, `ask ${i} ${'q '.repeat(100)}`, `reply ${i} ${'r '.repeat(200)}`));

function make(turns: any[], o: any = {}) {
  const committed: any[] = [];
  const events: any[] = [];
  const r = new SwitchRunner({
    home: '/home/me',
    prefs: () => ({ claudeBin: '/bin/claude', permission: 'default' }),
    emit: (e: any) => events.push(e),
    invalidate: () => {},
    claim: () => {},
    unclaim: () => {},
    changed: () => {},
    permissionParams: () => ({}),
    git: { info: async () => ({ branch: 'main' }), status: async () => ({ files: [] }) },
    ref: () => ({ kind: 'codex', id: 't1' }),
    chats: {
      record: () => ({ segments: [{ kind: 'codex', nativeId: 't1', start: 0, count: null, model: 'gpt' }], meta: {} }),
      commit: (rec: any) => (committed.push(rec), true),
    },
    codex: { cwdOf: () => '/w', summarize: async () => 'note', ensureResumed: async () => {} },
    claude: { registerSession: () => {}, isFresh: () => true, cwdOf: () => '/w', accountOf: () => null },
    ...o,
  });
  r.chatTurns = async () => ({
    segs: [{ kind: 'codex', nativeId: 't1', start: 0, count: null, model: 'gpt' }],
    cwd: '/w',
    failed: [],
    turns,
  });
  return { r, committed, events };
}

test('a switch stores the receipt with the segment and in the divider note, and names the turns it cut', async () => {
  const { r, committed } = make(long(60));
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', modelLabel: 'Opus', contextWindow: 20_000 });
  assert.equal(res.ready, true);
  const receipt = committed[0].segments.at(-1).handoff.receipt;
  assert.equal(receipt.turns, 60);
  assert.ok(receipt.shortened > 0 && receipt.omitted > 0);
  assert.equal(receipt.window, 20_000);
  assert.equal(receipt.readBack, 'tool');
  assert.deepEqual(res.note.receipt, receipt);
  assert.ok(res.prefix.length <= 20_000 * 0.4 * 3);
  assert.match(res.prefix, /Left out: t1-t\d+\./);
  assert.match(res.prefix, /MoPilot tool list_events/);
  assert.equal(committed[0].segments.at(-1).handoff.text, res.prefix);
  assert.equal(res.images, undefined);
});

test("a window the picker does not know is the context service's for that model, else a guess; the answer may come late", async () => {
  const asked: any[] = [];
  const { r } = make(long(60), { windowOf: async (...a: any[]) => (asked.push(a), 16_000) });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto' });
  assert.equal(res.ready, true);
  assert.deepEqual(asked[0].slice(0, 3), ['c', 'claude', 'opus']);
  assert.equal(asked[0][3], null);
  assert.ok(res.prefix.length <= 16_000 * 0.4 * 3);
  // nothing known: the runner's own default asks nothing and the first-tier guess applies
  assert.equal(make([]).r.windowOf('c', 'claude', 'opus', null), null);
  // a lookup that fails is a guess too, never a failed switch
  const broken = make(long(60), { windowOf: async () => Promise.reject(new Error('server down')) });
  const guessed = await broken.r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto' });
  assert.equal(guessed.ready, true);
  assert.equal(broken.committed[0].segments.at(-1).handoff.receipt.window, 200_000);
});

test('a conversation that cannot fit the target is said, with the sheet’s choices, and nothing is switched', async () => {
  const { r, committed, events } = make(long(10));
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 1_000 }, 3);
  assert.equal(res.ready, false);
  assert.match(res.error, /^This chat is too long for Claude Code\. Switch with a summary instead\. Your message is kept in the queue/);
  assert.ok('This chat is too long for Claude Code. Switch with a summary instead.'.length <= 72);
  assert.equal(committed.length, 0);
  assert.deepEqual(events.at(-1), { kind: 'toast', level: 'error', text: res.error.split(' Your message')[0] });
  // the workspace only still goes ahead on that window
  const workspace = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'workspace', contextWindow: 1_000 });
  assert.equal(workspace.ready, true);
  assert.equal(committed[0].segments.at(-1).handoff.receipt.mode, 'workspace');
});

test('an agent without MoPilot tools gets the history in a file of the chat’s folder, written before the text names it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-files-'));
  const historyFile = createHandoffHistory({ root: () => dir });
  const { r } = make(long(60), { hasTools: () => false, historyFile });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  const file = historyFile.pathOf('c');
  assert.match(res.prefix, new RegExp(`written to ${JSON.stringify(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const body = fs.readFileSync(file, 'utf8');
  assert.match(body, /^# Earlier conversation of this chat, turns t1 to t60/);
  assert.match(body, /### Turn 1\nUser: ask 0/);
  assert.match(body, /### Turn 60\n/);
  assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.equal(res.note.receipt.readBack, 'file');
  // removed with the chat; removing it again is no error
  await historyFile.remove('c');
  assert.equal(fs.existsSync(file), false);
  await historyFile.remove('c');
});

test('a history file that cannot be written leaves the agent told to ask, and the switch goes ahead', async () => {
  const written: string[] = [];
  const { r } = make(long(60), {
    hasTools: () => false,
    historyFile: { pathOf: () => '/x/history.md', write: async (id: string) => (written.push(id), Promise.reject(new Error('disk full'))) },
  });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  assert.equal(res.ready, true);
  assert.deepEqual(written, ['c']);
  assert.match(res.prefix, /ask the user if you need what they said/);
  assert.equal(res.note.receipt.readBack, null);
  // a Host: no tools and no file: the same words
  const host = make(long(60), { hasTools: () => false });
  const out = await host.r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  assert.match(out.prefix, /ask the user/);
});

test('earlier pictures that still exist go again with the message, newest few, once each; a target that takes none gets a list', async () => {
  const gone = path.join(folder, 'gone.png');
  const turns = [
    turn(0, 'see', 'ok', [
      { type: 'localImage', path: picture },
      { type: 'localImage', path: gone },
      { type: 'image', url: 'data:image/png;base64,AA' },
    ]),
    turn(1, 'again', 'ok', [{ type: 'localImage', path: picture }]),
  ];
  const { r, committed } = make(turns);
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto' });
  assert.deepEqual(res.images, [picture]);
  assert.deepEqual(committed[0].segments.at(-1).handoff.receipt.images, { sent: 1, total: 4 });
  assert.match(res.prefix, /\[image\] "[^"]*shot\.png"/);
  // the record says one picture comes with the message, and the receipt names it
  assert.match(res.prefix, /^<sage-handoff from="Codex" mode="auto" images="1">/);
  // a small window carries no pictures: they are listed in the record, and nothing is promised
  const small = make(turns);
  const tight = await small.r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 4_000 });
  assert.equal(tight.images, undefined);
  assert.doesNotMatch(tight.prefix, /images=/);
  // a basic harness that has not said it takes images gets none sent again
  const basic = make(turns, { acpHost: { takesImages: () => false, tools: {} } });
  const { takesImages } = require('../electron/session/switchHandoff.cjs');
  assert.equal(takesImages(basic.r, 'acp:kimi', { chat: { key: 'acp:kimi:s' } }), false);
  assert.equal(takesImages(basic.r, 'acp:kimi', null), false);
  assert.equal(takesImages(make([], { acpHost: { takesImages: () => true } }).r, 'acp:kimi', { chat: { key: 'k' } }), true);
  assert.equal(takesImages(basic.r, 'codex', null), true);
  // none to send in a summary or the workspace only
  const ws = await make(turns).r.perform('c', { harness: 'claude', model: 'opus', mode: 'workspace' });
  assert.equal(ws.images, undefined);
});

test('a note that cannot be written falls back to the workspace; any other failure of the record does too, but too large never does', async () => {
  const { r, events, committed } = make(long(3), { codex: { cwdOf: () => '/w', summarize: async () => '' } });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'summary' });
  assert.equal(res.ready, true);
  assert.equal(committed[0].segments.at(-1).handoff.mode, 'workspace');
  assert.match(
    events.find((e) => /Handoff note failed/.test(e.text ?? '')).text,
    /Handoff note failed \(The summary came back empty\); continuing with the workspace only/,
  );
});

test('the handoff string a caller asks for is the text of the same record', async () => {
  const { r } = make(long(2));
  const text = await r.handoff({
    chatId: 'c',
    mode: 'auto',
    since: 0,
    from: 'codex',
    ref: { kind: 'codex', id: 't1' },
    target: { harness: 'claude', model: 'opus' },
    cwd: '/w',
    turns: long(2),
    fromModel: 'gpt',
  });
  assert.match(text, /^<sage-handoff from="Codex" mode="auto">/);
});

test('whether the target reads cut turns with a tool is asked each time; a failed answer is no tool, so the history goes to a file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-asked-'));
  const historyFile = createHandoffHistory({ root: () => dir });
  const asked: string[] = [];
  const { r } = make(long(60), {
    hasTools: async (h: string) => Promise.reject((asked.push(h), new Error('caps unreadable'))),
    historyFile,
  });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  assert.equal(res.ready, true);
  assert.deepEqual(asked, ['claude']);
  assert.equal(res.note.receipt.readBack, 'file');
});

test('the too-long words stay one short line, whatever the agent is called', () => {
  const short = tooLargeSaid('Codex');
  assert.equal(short, 'This chat is too long for Codex. Switch with a summary instead.');
  const named = tooLargeSaid('A Very Long Agent Name Indeed');
  assert.equal(named, 'This chat is too long for A Very Long A…. Switch with a summary instead.');
  assert.ok(named.length <= 72, named);
});

test("a basic agent's record names the agent by its own label, or by its kind when nothing knows it, from the folder it ran in", async () => {
  const run = (acpQuirks: any, ref: any) =>
    basicRecord(
      { home: '/home/me', acpHost: null, acpQuirks, workspace: async (cwd: string) => `## Workspace\nDirectory: ${cwd}` },
      ref,
      undefined,
    );
  const known = await run({ describe: () => ({ label: 'Kimi' }) }, { kind: 'acp:kimi', id: 'k1', key: 'acp:kimi:k1' });
  assert.match(known, /from="Kimi"/);
  assert.match(known, /Directory: \/home\/me/);
  const unknown = await run({ describe: () => null }, { kind: 'acp:ghost', id: 'g1' });
  assert.match(unknown, /from="acp:ghost"/);
});

test('a goal the user chose to continue is set again after the message, and a chat that is new holds no tabs or locks', async () => {
  const held: string[] = [];
  const { r } = make(long(2), { held: (id: string) => (held.push(id), []) });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', goal: 'ship it' });
  assert.equal(res.ready, true);
  assert.equal(res.after.length, 1);
  assert.deepEqual(held, ['c']);
  // a summary for a new chat holds none of this chat's tabs or locks
  const summary = await r.summaryNote('c', 'Claude Code');
  assert.match(String(summary.text ?? summary), /sage-handoff/);
  assert.deepEqual(held, ['c'], 'the new chat holds none, so none are asked');
  const plain = await make(long(2)).r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto' });
  assert.equal(plain.after, undefined);
});

test('a MoMo chat is never told to call a MoPilot tool; it gets the file only when the file is in its workspace, else it is told to ask', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-momo-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-momo-out-'));
  const run = async (workspace: string | null, root: string) => {
    const historyFile = createHandoffHistory({ root: () => root });
    const asked: string[] = [];
    const { r } = make(long(60), {
      hasTools: async (h: string) => (asked.push(h), true),
      historyFile,
      isolated: (id: string) => id === 'c',
      workspaceOf: () => workspace,
    });
    const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
    return { res, asked, file: historyFile.pathOf('c') };
  };
  // the history file stands in the workspace: the brain can read it
  const inside = await run(dir, dir);
  assert.deepEqual(inside.asked, []);
  assert.equal(inside.res.note.receipt.readBack, 'file');
  assert.ok(fs.existsSync(inside.file));
  // the workspace is another folder: the file is out of its reach, and so is the tool
  const apart = await run(dir, outside);
  assert.deepEqual(apart.asked, []);
  assert.equal(apart.res.note.receipt.readBack, null);
  assert.doesNotMatch(apart.res.prefix, /list_events/);
  // a MoMo chat with no workspace known reads nothing
  assert.equal((await run(null, dir)).res.note.receipt.readBack, null);
  // another chat still gets the tool
  const { r } = make(long(60), { hasTools: () => true, isolated: () => false });
  const other = await r.perform('d', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  assert.equal(other.note.receipt.readBack, 'tool');
});

test('a MoMo chat whose paths cannot be resolved still gets the history file in its workspace', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-receipt-momo-unresolved-'));
  t.mock.method(fs, 'realpathSync', () => {
    throw new Error('EACCES');
  });
  const { r } = make(long(60), {
    historyFile: createHandoffHistory({ root: () => dir }),
    isolated: () => true,
    workspaceOf: () => dir,
  });
  const res = await r.perform('c', { harness: 'claude', model: 'opus', mode: 'auto', contextWindow: 20_000 });
  assert.equal(res.note.receipt.readBack, 'file');
});
