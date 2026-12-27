// What another agent, chat or machine is handed names no secret's file, in the message that gave it and in the steps that read it.
// Everything that composes such a text is listed here (COMPOSERS): a new one is added to the list.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { handedOver, secretNote } from '../shared/secretShape.mjs';
import { readChatReferences } from '../src/lib/readChatReferences.ts';
import { transcriptMarkdown } from '../shared/transcriptMarkdown.mjs';
import { quoteReport } from '../shared/sideSessions.mjs';
import { composeHandoff } from '../shared/handoff.mjs';
import { continueHandoff } from '../shared/host/continueHandoff.mjs';
import { fullHistoryText } from '../shared/handoffTurns.mjs';
import { codex, selectSegment, setup } from './support/controller/fixture.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createContinueHandoff } = require('../electron/host/continueHandoff.cjs');
const { LOCAL_HOST_ID } = require('../electron/host/ownership.cjs');
const { composeFor } = require('../electron/session/switchHandoff.cjs');
const { SwitchRunner } = require('../electron/session/switch.cjs');
const { ItemsLog } = require('../electron/platform/itemsLog.cjs');
const { eventsOf, snippetOf } = require('../electron/capabilities/tools/sessionText.cjs');
const { readTurns } = require('../electron/capabilities/tools/sessionTurns.cjs');
const { lastLines } = require('../electron/capabilities/tools/terminalTools.cjs');
const { readPeerReference, readPeerTranscript } = require('../electron/session/peerTranscript.cjs');
const { createPanelMentions } = require('../electron/app/chromePanelMentions.cjs');
const { wireSecrets } = require('../electron/app/secretsWiring.cjs');
const { createQueries } = require('../electron/harness/claude/queries.cjs');
const { createTitleHelper } = require('../electron/harness/claude/titleHelper.cjs');
const { AcpTitleSessions } = require('../electron/harness/acp/titleSessions.cjs');
const { redactor, DOTS } = require('../shared/secretRedact.cjs');
const { PeerMessageService } = require('../electron/session/peerMessages.cjs');
const { addGuard, addHook } = require('../electron/session/hookChain.cjs');
const { turnWatch } = require('../electron/cli/wait.cjs');
const { CommandLineServer } = require('../electron/cli/server.cjs');
const { cliMessageId } = require('../electron/remote/messageIdentity.cjs');

const DIGEST = '0123456789abcdef01234567';
const FILE = `/Users/me/Library/Application Support/MoPilot/secrets/files/${DIGEST}/OPENAI_API_KEY`;
const NOTE = secretNote([{ name: 'OPENAI_API_KEY', path: FILE }]);
const CURL = `curl -H "Authorization: Bearer $(cat "${FILE}")" https://api.openai.com/v1/models`;
const user = (text: string) => ({ type: 'userMessage', content: [{ type: 'text', text }] });
const turns = [
  {
    id: 't1',
    status: 'completed',
    items: [
      user(`Check the account.\n\n${NOTE}`),
      { type: 'commandExecution', command: CURL, exitCode: 0, aggregatedOutput: `read ${FILE}\n` },
      { type: 'commandExecution', command: `cat "${FILE}"`, commandActions: [{ type: 'read', path: FILE }], exitCode: 0 },
      // the cut of a long command falls inside the path
      { type: 'commandExecution', command: `echo ${'x'.repeat(110)}; cat "${FILE}"`, exitCode: 0 },
      { type: 'commandExecution', command: `ls "${path.dirname(FILE)}"`, exitCode: 0 },
      { type: 'agentMessage', text: `I read ${FILE}.` },
    ],
  },
  { id: 't2', status: 'completed', items: [user(NOTE), { type: 'agentMessage', text: 'Noted.' }] },
];
const clean = (where: string, text: string, said = 'Check the account.') => {
  assert.ok(text.includes(said), `${where} says what was said`);
  assert.ok(!text.includes('Saved secret'), `${where} holds the note`);
  assert.ok(!text.includes(DIGEST.slice(0, 6)), `${where} holds the path`);
};

test('a chat continued on another machine takes no note and no path, read here or from the mirror', async () => {
  const local = { turns, failed: [], label: 'Codex', model: null };
  const items = [
    { t: 'user', turnId: 'a', text: `Check the account.\n\n${NOTE}` },
    { t: 'assistant', turnId: 'a', text: CURL },
  ];
  const handoff = createContinueHandoff({
    mirror: () => ({ items, complete: true }),
    snapshot: async () => ({ rev: 0, items: [] }),
    hostState: () => 'offline',
    localTurns: async () => local,
    labelOf: () => 'Codex',
    report: () => {},
  });
  const here = await handoff.build({ chatId: 'c', sourceHostId: LOCAL_HOST_ID, cwd: '/w' });
  clean('the handoff', here.text);
  assert.match(here.text, /- Ran `curl -H .*secrets\/files\/\(hidden\)/);
  assert.match(here.text, /\(The user gave a saved secret here\.\)/);
  clean('the mirror', (await handoff.build({ chatId: 'c', sourceHostId: 'far', cwd: '/w' })).text);
});

const runner = (o: object = {}) => ({
  label: () => 'Codex',
  workspace: async () => '',
  held: () => ({}),
  windowOf: async () => null,
  hasTools: () => false,
  ...o,
});
const switched = (r: any, mode: string, from = turns) =>
  composeFor(r, {
    chatId: 'chat',
    mode,
    since: 0,
    from: 'claude',
    ref: {},
    target: { harness: 'codex', model: null },
    cwd: '/w',
    turns: from,
    fromModel: null,
    holds: false,
  });

test('a harness switch hands over the steps without the path, in the text, the history file and the summary', async () => {
  let written = '';
  const historyFile = { pathOf: () => '/h', write: async (_id: string, text: string) => ((written = text), true) };
  const long = Array.from({ length: 400 }, (_x, i) => ({ id: `l${i}`, items: [user(`${i} ${'y '.repeat(2000)}`)] }));
  const out = await switched(runner({ historyFile }), 'full', [...turns, ...long, ...turns] as any);
  clean('the handoff', out.text);
  clean('the history file', written);
  clean('a turn read back', readTurns({ turns }, ['t1']));
  const summary = await switched(runner({ summarize: async () => `Key in ${FILE}\n${NOTE}\nCheck the account.` }), 'summary');
  clean('the summary', summary.text);
});

test('what a helper run of Claude Code or an ACP agent writes about a chat (a note, a title, an error) shows dots', async () => {
  const value = 'sk-proj-Hand1Over2Note3';
  redactor.add('NOTE_KEY', value);
  let said: any[] = [];
  const query = () =>
    Object.assign(
      (async function* () {
        yield* said;
      })(),
      { generateSessionTitle: async () => `Use ${value}` },
    );
  const queries = createQueries(
    { sdk: async () => ({ query }) },
    { auth: { cleanEnv: () => ({}) }, cli: { findBinary: async () => '/bin/claude' } },
  );
  const reply = (text: string) => [{ type: 'assistant', message: { content: [{ type: 'text', text }] } }, { type: 'result' }];
  // the note is split where a chunk of the CLI's ends
  said = [...reply(`It uses the key ${value.slice(0, 9)}`).slice(0, 1), ...reply(`${value.slice(9)}.`)];
  const summary = await switched(runner({ summarize: () => queries.summarize('s', '/w', 'note') }), 'summary');
  assert.ok(summary.text.includes(`It uses the key NOTE_KEY ${DOTS}.`));
  assert.ok(!JSON.stringify(summary).includes(value));
  said = [{ type: 'result', is_error: true, result: `refused ${value}` }];
  await assert.rejects(queries.summarize('s', '/w', 'note'), { message: `refused NOTE_KEY ${DOTS}` });
  said = reply(`Use ${value}`);
  const titled = `Use NOTE_KEY ${DOTS}`;
  assert.equal(await queries.title('x', '/w'), titled);
  const helper = createTitleHelper({ sdk: async () => ({ query }), options: async () => ({}) });
  assert.equal(await helper.title('x'), titled);
  helper.closeAll();
  const titles = new AcpTitleSessions();
  const agent = {
    caps: {},
    notify() {},
    request: async (method: string, { sessionId }: any) => {
      if (method === 'session/new') return { sessionId: 't' };
      const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Use ${value}` } };
      titles.take(agent, 'session/update', { sessionId, update });
      return {};
    },
  };
  assert.equal(await titles.write(agent, '/w', 'x', 1000), titled);
});

test("a new chat started from an ACP chat's record takes no note and no path", async () => {
  const items = new ItemsLog(mkdtempSync(path.join(tmpdir(), 'secret-basic-')), { coalesceMs: 1 });
  const key = 'acp:opencode:one';
  items.append(key, { t: 'session', harness: 'opencode', sessionId: 's', cwd: '/w', at: 1 });
  items.append(key, { t: 'user', turnId: 't', user: { content: user(`Check the account.\n\n${NOTE}`).content }, at: 1 });
  const update = {
    sessionUpdate: 'tool_call',
    toolCallId: 'x',
    title: CURL,
    kind: 'execute',
    status: 'completed',
    rawInput: { command: CURL },
  };
  items.append(key, { t: 'update', turnId: 't', update, at: 2 });
  items.append(key, { t: 'end', turnId: 't', stopReason: 'end_turn', at: 3 });
  await items.flush(key);
  const r = runner({
    ref: () => ({ kind: 'acp:opencode', id: 'one', key }),
    acpHost: { items },
    acpQuirks: { describe: () => ({ label: 'opencode' }) },
    home: '/w',
    basicRecord: SwitchRunner.prototype.basicRecord,
  });
  for (const keep of [undefined, 1]) clean('the record', await SwitchRunner.prototype.summaryNote.call(r, 'c', 'Codex', keep));
});

test('a snippet cut out of a transcript, and the end of a terminal, hold no half of a path', () => {
  const events = eventsOf(turns);
  for (const words of ['$(cat', 'bearer', 'account', 'read', 'echo']) {
    const found = snippetOf(events, words);
    assert.ok(found, words);
    assert.ok(!found!.includes(DIGEST.slice(0, 6)), `${words}: ${found}`);
  }
  assert.equal(snippetOf(events, DIGEST), null);
  const end = `/OPENAI_API_KEY ${'z'.repeat(20_000 - 20)}`;
  assert.ok(!lastLines(`${FILE} ${'z'.repeat(20_000 - 20)}`, 5).includes(end.slice(0, 15)));
});

test('what an agent hands a tool that keeps, tells or shows it names no secret file; one that acts gets the path', () => {
  const got: any[] = [];
  const live: any = { controller: {}, chats: {}, chatDeletion: {}, capabilities: { register() {}, invoke: (...a: any[]) => got.push(a) } };
  wireSecrets({ live, userData: mkdtempSync(path.join(tmpdir(), 'secret-tells-')), every: (() => ({ unref() {} })) as any });
  const told = ['start_session', 'hand_off_to_session', 'send_message', 'send_message_to_chat', 'reply_to_message'];
  // a scheduled run and a bot's worker are other chats, which read the prompt later
  told.push('create_scheduled_task', 'update_scheduled_task', 'bot_worker_start', 'bot_item_add', 'group_post', 'set_session_title');
  for (const tool of told) {
    live.capabilities.invoke('c', 's', tool, { cwd: '/w', message: `Check the account.\n${NOTE}` }, {});
    assert.deepEqual(got.at(-1)[3], { cwd: '/w', message: 'Check the account.' }, tool);
  }
  live.capabilities.invoke('c', 's', 'run_in_terminal', { command: CURL }, {});
  assert.deepEqual(got.at(-1)[3], { command: CURL });
});

/** A chat's record of one session whose history is `held`. */
const peer = (held: any[]) => [{ segments: [{ kind: 'codex', nativeId: 'c' }] }, async () => ({ turns: held })] as const;
const LINK = '[Chat](session://t9)';
const mention = async (held: any[], live: any[] = []) =>
  (
    await readChatReferences(LINK, {
      sharedTurns: async () => ({ turns: held as any, earlierContentOmitted: false }),
      snapshot: async () => ({ chats: {} }),
      state: () => ({ threads: {}, segments: {}, runtime: { t9: { activeTurnId: live[0]?.id ?? null, turns: live } } }),
      noteChat() {},
      title: () => 'Chat',
      transcript: (title, t) => transcriptMarkdown(title, t),
    })
  )[0].text!;

/** Each function that makes a text of a chat for another agent, another machine, a new chat, a child or a parent. */
const COMPOSERS: Record<string, (held: any[]) => string | Promise<string>> = {
  composeHandoff: (held) =>
    composeHandoff({ from: 'claude', mode: 'full', turns: held, since: 0, targetModel: '', note: null, workspace: '' } as any),
  continueHandoff: (held) => continueHandoff({ turns: held, fromLabel: 'Codex', cwd: '/w', partial: false } as any).text,
  composeFor: async (held) => (await switched(runner(), 'full', held)).text,
  fullHistoryText: (held) => fullHistoryText(held, 1),
  readTurns: (held) => JSON.stringify(readTurns({ turns: held }, ['t1', 't2'])),
  snippetOf: (held) => ['account', 'read', '$(cat'].map((words) => snippetOf(eventsOf(held), words)).join('\n'),
  readPeerTranscript: async (held) => JSON.stringify(await readPeerTranscript(peer(held)[0], {}, peer(held)[1])),
  readPeerReference: async (held) => JSON.stringify(await readPeerReference(...peer(held))),
  readChatReferences: (held) => mention(held),
  'readChatReferences, of a running turn': (held) => mention([], held),
};
for (const [name, compose] of Object.entries(COMPOSERS))
  test(`${name} gives out no secret's path and no line that gave one`, async () => clean(name, await compose(turns)));

/** Chat B, whose turns end on a reply that names its secret's file, and all that follows the controller to hand that reply on. */
function telling() {
  const { c, chats, execs } = setup();
  for (const id of ['A', 'B']) {
    selectSegment(c, chats, id, [['codex', `native-${id}`]]);
    c.state.get(id);
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'secret-ends-'));
  const file = path.join(dir, 'peer-messages.json');
  const service = new PeerMessageService({ file, controller: c, exists: () => true, authorize: () => true, gate: () => null });
  // as PeerRuntime follows the controller
  addGuard(c, 'beforeDispatch', (e: any) => service.beforeDispatch(e));
  addGuard(c, 'onDispatchResult', (e: any) => service.result(e));
  addHook(c, 'onFinished', (e: any) => service.finished(e));
  const told: any[] = [];
  addHook(c, 'onFinished', (e: any) => void told.push(e));
  const started = (n: number) => waitFor(() => execs.filter((e) => e.chatId === 'B').length === n, 'the turn to start');
  /** B's turn, as Codex tells it. */
  const answers = (id: string) => {
    const said = (method: string, params: object) => c.onCodexMessage(codex(method, { threadId: 'native-B', ...params }));
    said('turn/started', { turn: { id } });
    said('item/completed', { turnId: id, item: { type: 'agentMessage', text: `Works. The key is in "${FILE}".` } });
    said('turn/completed', { turn: { id, status: 'completed' } });
  };
  return { c, dir, file, service, execs, told, started, answers };
}

test("the reply a turn ends on reaches the chat that asked, and the parent's note, without the file", async () => {
  const { service, file, execs, told, started, answers } = telling();
  await service.send('A', { targetChatId: 'B', requestId: 'r', body: 'Which key do you use?' });
  await started(1);
  answers('t1');
  await waitFor(() => execs.some((e) => e.chatId === 'A'), 'the reply to reach the chat that asked');
  clean("the asking chat's message", execs.find((e) => e.chatId === 'A')!.item.text, 'Works. The key is in');
  clean('the journal', readFileSync(file, 'utf8'), 'Works. The key is in');
  // the orchestrator quotes a child's completion to its parent
  clean('the report', quoteReport(told.find((e) => e.chatId === 'B').text)!.report, 'Works. The key is in');
});

test('`mopilot chat send --wait` prints the reply without the file', async () => {
  const { c, dir, started, answers } = telling();
  const call = async (_client: any, _method: string, p: any) => {
    const item = { id: cliMessageId('B', p.sendId), text: p.text, attachments: [], opts: { human: true } };
    await c.send('B', item, null, true);
    void started(1).then(() => answers('t1'));
    return { sent: true };
  };
  const server = new CommandLineServer({
    dir,
    remote: () => ({ call }),
    registry: () => null,
    records: () => null,
    approve: async () => true,
    turns: () => turnWatch(c),
  });
  const printed = await server.run('chat.send', { chat: 'B', text: 'Which key do you use?', wait: true });
  clean('the command line', printed.reply, 'Works. The key is in');
});

test('the end of a mentioned chat, which is all of a long one that is kept, holds no half of a path', async () => {
  const held = (n: number) => [...turns, { id: 'z', status: 'completed', items: [{ type: 'agentMessage', text: 'z'.repeat(n) }] }];
  const whole = transcriptMarkdown('Chat', held(1) as any);
  for (let into = -8; into < 30; into += 6) {
    const text = await mention(held(32_001 - whole.length + whole.lastIndexOf(DIGEST) + into));
    assert.ok(!text.includes(DIGEST.slice(-3)) && !text.includes('OPENAI_API_KEY'), text.slice(0, 200));
  }
  // the same from Chrome's side panel, whose history main reads
  const panel = createPanelMentions({
    peerRuntime: { readReference: () => readPeerReference(...peer(turns)) },
    known: () => true,
  } as any);
  const [reference] = await panel.references(LINK);
  clean('the panel', reference.text);
});

test('what has no secret in it is handed over as it is, and JSON of a note as JSON', () => {
  const plain = { a: ['  x  ', 1, null, true], b: { c: '' } };
  assert.deepEqual(handedOver(plain), plain);
  assert.equal(handedOver(undefined), undefined);
  const json = handedOver(JSON.stringify({ text: `Do it.\n${NOTE}\nNow.` }));
  assert.deepEqual(JSON.parse(json), { text: 'Do it.\nNow.' });
});
