// A Claude Code chat a terminal is still working on takes no message from the side panel, a paired phone, the command line or another chat: none of them has a window that follows the chat (electron/app/transcriptWatchers.cjs runsElsewhere, #6607).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createMemoryLink } from '../shared/remote/transport.mjs';
import { setup } from './support/controller/fixture.ts';
import { settle } from './support/remote-kit.ts';

const require = createRequire(import.meta.url);
const { createChromePanel, projectsFileOf } = require('../electron/app/chromePanel.cjs');
const { createTranscriptWatchers } = require('../electron/app/transcriptWatchers.cjs');
const { ExternalWrites, RUNS_ELSEWHERE } = require('../electron/session/contract/reconcile.cjs');
const { createPeerGate } = require('../electron/session/peerGate.cjs');
const { PANEL } = require('../electron/remote/service.cjs');
const { CLI_CLIENT } = require('../electron/cli/server.cjs');

const SID = '0b6f2c1e-8d1c-4a57-9f0e-3f6f7f2f9a11';
const CHAT = `claude:${SID}`;
const record = (r: object) => `${JSON.stringify(r)}\n`;
const PROMPT = record({ type: 'user', message: { role: 'user', content: 'Build it' } });
const WORKING = record({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash' }] } });
const DONE = record({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Built' }] } });

/** A terminal's `claude`, plain, so its command line names no session: only its transcript shows it. No window follows the chat. */
function world(t: any) {
  const h = setup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-elsewhere-'));
  const file = path.join(dir, `${SID}.jsonl`);
  fs.writeFileSync(file, PROMPT + WORKING);
  const { c } = h;
  const external = new ExternalWrites({ state: c.state, isCurrent: (chatId: string, source: any) => c.isCurrentSource(chatId, source) });
  t.after(() => {
    external.forget(CHAT);
    for (const made of [dir, h.chats.dir]) fs.rmSync(made, { recursive: true, force: true });
  });
  const own = { writes: false };
  const claude = { ownWrites: () => own.writes, turnApi: { findTranscript: async (id: string) => (id === SID ? file : null) } };
  const { runsElsewhere } = createTranscriptWatchers({
    broadcast: () => {},
    claude,
    live: { external, controller: c, codex: { runningElsewhere: async () => false } },
  } as any);
  const sent: string[] = [];
  const history = async () => ({ turns: [], earlierContentOmitted: false });
  const panel = createChromePanel({
    live: { chats: h.chats, controller: c, peerRuntime: { readHistory: Object.assign(history, { recent: history }) }, runsElsewhere },
    claude: {},
    sources: {
      claude: async () => [{ key: CHAT, title: 'In a terminal', at: 1 }],
      codex: async () => [{ key: 'cdx', title: 'Codex', at: 2 }],
    },
    home: h.chats.dir,
    projectsFile: projectsFileOf(h.chats.dir),
    prefs: () => ({}),
    usable: async () => true,
    starter: {},
    send: async (chatId: string) => (sent.push(chatId), { action: 'started', id: 'x' }),
    open: () => {},
  });
  const gate = createPeerGate({
    record: (id: string) => h.chats.records.get(id),
    state: (id: string) => c.state.get(id),
    goalStatus: () => null,
    ref: (id: string) => c.ref(id),
    availability: () => null,
    elsewhere: runsElsewhere,
  } as any);
  return { h, c, file, own, panel, sent, gate, runsElsewhere };
}

test('while a terminal works on the chat no message goes in beside it, and it goes once the terminal is done', async (t) => {
  const { panel, sent, file, gate, c } = world(t);
  const send = (client: any) => panel.service.call(client, 'chat.send', { chatId: CHAT, text: 'And test it' });
  await panel.service.call(PANEL, 'chats.recent', {});
  // the panel, the command line, and a phone over its link
  for (const client of [PANEL, CLI_CLIENT]) await assert.rejects(send(client), { message: RUNS_ELSEWHERE });
  const link = createMemoryLink();
  link.addPair('p1');
  panel.service.attach(link.mac);
  t.after(() => panel.service.detach());
  const phone = link.phone('p1');
  const answers: any[] = [];
  phone.onMessage((m: any) => answers.push(m));
  const ask = async (id: string) => {
    await phone.send({
      id,
      t: 1,
      kind: 'request',
      method: 'chat.send',
      params: { chatId: CHAT, text: 'And test it', sendId: 'phone-send-0001' },
    });
    await settle();
    return answers.find((m) => m.inReplyTo === id);
  };
  const refused = await ask('r1');
  assert.deepEqual([refused.ok, refused.error.message], [false, RUNS_ELSEWHERE]);
  assert.equal(await gate(CHAT), 'running_elsewhere', 'nor a message from another chat');
  assert.equal(c.state.get(CHAT).runningElsewhere, true, 'and whoever shows the chat can say so');
  assert.deepEqual(sent, []);

  fs.appendFileSync(file, DONE);
  await send(PANEL);
  await send(CLI_CLIENT);
  // the phone's own retry, under the same id
  assert.equal((await ask('r2')).ok, true);
  assert.equal(await gate(CHAT), null);
  assert.equal(c.state.get(CHAT).runningElsewhere, false);
  assert.deepEqual(sent, [CHAT, CHAT, CHAT]);
});

test('a terminal closed mid-turn, this app’s own turn and another harness’s chat hold no message back', async (t) => {
  const { panel, sent, file, own, runsElsewhere, c } = world(t);
  const list = () => panel.service.call(PANEL, 'chats.recent', {});
  const send = (chatId: string) => panel.service.call(PANEL, 'chat.send', { chatId, text: 'Go on' });
  await list();
  // silent for more than a minute: its writer has gone, as the window has it
  const past = new Date(Date.now() - 61_000);
  fs.utimesSync(file, past, past);
  await send(CHAT);
  fs.utimesSync(file, new Date(), new Date());
  own.writes = true;
  await send(CHAT);
  // Codex locks a thread another client writes, so its own send finds that; what a window saw of one still counts
  await send('cdx');
  assert.deepEqual(sent, [CHAT, CHAT, 'cdx']);
  c.state.patch('cdx', { runningElsewhere: true });
  assert.equal(await runsElsewhere('cdx'), true);
  await assert.rejects(send('cdx'), { message: RUNS_ELSEWHERE });
});
