// A known value is put in, and looked for on the far side of every place it must never reach, through the real code.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { secretNote } from '../shared/secretShape.mjs';
import { transcriptMarkdown } from '../shared/transcriptMarkdown.mjs';

const require = createRequire(import.meta.url);
const { redactor, DOTS } = require('../shared/secretRedact.cjs');
const { inbound } = require('../shared/secretInbound.cjs');
const { createSecretVault } = require('../electron/platform/secretVault.cjs');
const { ItemsLog } = require('../electron/platform/itemsLog.cjs');
const { recordSessionUpdate, flushHeldText } = require('../electron/harness/acp/sessionUpdates.cjs');
const { searchChats } = require('../electron/harness/acp/history.cjs');
const { ControllerApprovals } = require('../electron/session/controllerApprovals.cjs');
const { buildDiagnostics } = require('../electron/support/diagnostics.cjs');
const { noteIgnored, recentIgnored } = require('../electron/ignored.cjs');
const { scrubDeep } = require('../shared/scrub.cjs');
const { cardOf } = require('../electron/capabilities/browser/chromePanelCards.cjs');
const { createTranscriptReader } = require('../electron/platform/claudeTranscriptRead.cjs');

// no vendor shape: only the saved value itself can be what hides it
const VALUE = 'correct horse+battery/staple=9';
const forms = [VALUE, Buffer.from(VALUE).toString('base64').replace(/=+$/, ''), encodeURIComponent(VALUE)];
const absent = (where: string, seen: unknown) => {
  const text = typeof seen === 'string' ? seen : JSON.stringify(seen);
  for (const form of forms) assert.ok(!text.includes(form), `${where} holds the secret`);
};
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (v: string) => Buffer.from(v).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
};
const root = mkdtempSync(path.join(tmpdir(), 'secret-surfaces-'));
const vault = createSecretVault({ root: () => root, safe: () => safe });
const saved = vault.save('chat', 'PASS', VALUE);
/** What the message is once the composer has sealed it. */
const message = `log in\n\n${secretNote([saved])}`;

function acpHost() {
  const events: any[] = [];
  const items = new ItemsLog(mkdtempSync(path.join(tmpdir(), 'secret-items-')), { coalesceMs: 1 });
  const host = {
    quirksOf: () => null,
    items,
    now: () => 1,
    emitEvent: (e: any) => events.push(e),
    publish: (_c: any, u: any) => events.push(u),
  };
  return { host, items, events };
}

test('the message sent, so the history, the recall and the title made from it, carries name and path only', () => {
  absent('message', message);
  assert.ok(message.includes(saved.path));
});

test('an agent that prints it: the stored transcript, the windows, the search and an export say name and dots', async () => {
  const { host, items, events } = acpHost();
  const chat: any = { key: 'acp:x:one', harness: 'x', prompting: { turnId: 't', received: true }, state: {} };
  items.append(chat.key, { t: 'prompt', turnId: 't', text: message, at: 1 });
  const chunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  for (const text of [`It is ${VALUE.slice(0, 7)}`, `${VALUE.slice(7)} and `, forms[1], ' and ', forms[2]])
    recordSessionUpdate(host, chat, chunk(text), undefined);
  recordSessionUpdate(host, chat, { sessionUpdate: 'tool_call', toolCallId: 'a', title: `echo ${VALUE}`, rawOutput: VALUE }, undefined);
  // text that ends like the start of the value is held, and recorded when the turn ends
  recordSessionUpdate(host, chat, chunk(' then corr'), undefined);
  flushHeldText(host, chat);
  await items.flush(chat.key);
  const stored = items.parse(await items.readText(chat.key));
  absent('transcript', stored);
  absent('windows', events);
  assert.ok(JSON.stringify(stored).includes(`PASS ${DOTS}`));
  absent('search index', await searchChats(items, (id: string) => ({ harness: 'x', sessionId: id }), 'it is'));
});

test('a Claude transcript read from disk, and the export made of it, are redacted', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'secret-claude-'));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, `${JSON.stringify({ type: 'assistant', text: VALUE })}\n`);
  const { readTail } = createTranscriptReader({ noteIgnored });
  absent('read transcript', await readTail(file, 4096));
  const turns = [{ items: [{ type: 'agentMessage', text: inbound.codex({ params: { text: VALUE } })[0].params.text }] }];
  absent('export', transcriptMarkdown('t', turns as any));
});

test('a permission card and the notification it raises show dots', () => {
  const said: any[] = [];
  const state: any = { approvals: [] };
  const fake: any = {
    state: { get: () => state, patch: (_id: string, p: object) => Object.assign(state, p) },
    rt: () => ({ approvalOwners: new Map() }),
    labelOf: () => 'Claude',
    kindOf: () => 'claude',
    chatTitle: () => 'Title',
    afterName: (_id: string, fn: () => void) => fn(),
    say: (...a: unknown[]) => said.push(a),
  };
  ControllerApprovals.prototype.addApproval.call(fake, 'chat', { id: 'a', method: 'x/run', params: { command: `curl -u ${VALUE}` } });
  absent('card', state);
  absent('notification', said);
  // a scheduled run that skips what it is asked waits for a secret all the same, and stops for anything else
  const stopped: string[] = [];
  Object.assign(state, { approvals: [], scheduled: { unattended: true, onApproval: 'skip' } });
  fake.stopChat = async (id: string) => stopped.push(id);
  fake.onSkipped = () => {};
  ControllerApprovals.prototype.addApproval.call(fake, 'chat', { id: 'b', method: 'sage/secretRequest', params: {} });
  assert.deepEqual(stopped, []);
  ControllerApprovals.prototype.addApproval.call(fake, 'chat', { id: 'c', method: 'sage/consent', params: {} });
  assert.deepEqual(stopped, ['chat']);
});

test('a log line, the diagnostics export and an error report are redacted', () => {
  noteIgnored(`run ${VALUE}`, new Error(`bad ${forms[2]}`));
  absent('log', recentIgnored());
  absent(
    'diagnostics',
    buildDiagnostics({ version: '1', platform: 'darwin', env: { X: VALUE }, ignored: [{ at: '', context: VALUE, message: forms[1] }] }),
  );
  absent('error report', scrubDeep({ message: `crash near ${VALUE}` }));
  assert.ok(redactor.text(VALUE).includes(DOTS));
});

test("the phone's card says to type it on the Mac, and carries no value", () => {
  const shown = cardOf({ id: 'a', method: 'sage/secretRequest', params: { name: 'PASS', reason: 'log in' } }, 'Claude');
  assert.equal(shown.macOnly, true);
  absent('phone', shown);
});
