// Auto-route replay's dataset: reading Claude Code and Codex transcripts into turns.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './support/scripts-shared-cli.ts';

const tx = await import('../scripts/auto-route/replay/transcripts.mjs');

const made: string[] = [];
const scratch = () => {
  const dir = tempDir('auto-route-replay-');
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const iso = (s: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString();

test('claudeTurns: one turn per typed request, with its model, effort, work and how it ended', () => {
  const long = 'x'.repeat(tx.KEEP_CHARS + 10);
  const turns = tx.claudeTurns(
    [
      null,
      { type: 'assistant', message: { model: 'claude-opus-5-5' } }, // before any request
      { type: 'user', uuid: 'u1', timestamp: iso(0), origin: { kind: 'human' }, message: { content: 'fix the bug' } },
      { type: 'api-request', timestamp: iso(1), params: { model: 'claude-haiku-5-5', output_config: { effort: 'low' } } },
      { type: 'api-request', params: { model: 'claude-opus-5-5', output_config: { effort: 'high' } } },
      { type: 'user', isSidechain: true, message: { content: 'sidechain' } },
      {
        type: 'assistant',
        timestamp: iso(2),
        message: {
          model: 'claude-opus-5-5',
          usage: { input_tokens: 3, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 },
          content: [{ type: 'tool_use' }, { type: 'text', text: ' first ' }],
        },
      },
      { type: 'user', timestamp: iso(3), message: { content: [{ type: 'tool_result' }] } },
      { type: 'user', isMeta: true, message: { content: 'meta' } },
      { type: 'assistant', message: { model: '<synthetic>' } },
      { type: 'assistant', isApiErrorMessage: true, timestamp: 'not a time', message: { model: 'claude-sonnet-5-5', content: 'plain' } },
      { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
      { type: 'user', message: { content: '<command-name>/clear</command-name>' } },
      { type: 'user', origin: { kind: 'task-notification' }, message: { content: 'a task finished' } },
      { type: 'user', timestamp: 'bad', message: { content: [{ type: 'image' }, { type: 'text', text: long }] } },
      { type: 'assistant' },
      { type: 'assistant', timestamp: iso(9), message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: long }] } },
      { type: 'user', message: { content: 42 } },
    ],
    { session: 'sess' },
  );
  assert.equal(turns.length, 2);
  const [a, b] = turns;
  assert.equal(a.id, 'u1');
  assert.equal(a.text, 'fix the bug');
  assert.equal(a.model, 'claude-opus-5-5');
  assert.equal(a.effort, 'high', "the effort the main loop asked for on the turn's model");
  assert.deepEqual(a.usage, { inputTokens: 3, outputTokens: 10, cachedReadTokens: 5, cachedWriteTokens: 7 });
  assert.equal(a.toolCalls, 1);
  assert.equal(a.answer, 'first');
  assert.equal(a.error, true);
  assert.equal(a.interrupted, true);
  assert.equal(a.durationMs, 3000);
  assert.equal(b.id, 'sess#1');
  assert.equal(b.text.length, long.length, 'the router reads the whole current request');
  assert.equal(b.effort, null);
  assert.equal(b.durationMs, null);
  assert.equal(b.answer.length, tx.KEEP_CHARS);
  assert.deepEqual(tx.claudeTurns([{ type: 'user', message: { content: '[Request interrupted by user]' } }]), []);
  const dump = tx.claudeTurns([{ type: 'user', message: { content: 'y'.repeat(tx.REQUEST_CHARS + 1) } }]);
  assert.equal(dump[0].text.length, tx.REQUEST_CHARS, 'only a pasted dump is cut');
});

test("claudeTurns on Claude Code's own line shapes: one usage per API message, no work after a notification, no compaction turn", () => {
  // as Claude Code writes them: each content block of one API message is its own line repeating the message's id and usage
  const block = (id: string, s: number, content: any[]) => ({
    type: 'assistant',
    timestamp: iso(s),
    message: { id, model: 'claude-opus-5-5', stop_reason: 'tool_use', usage: { input_tokens: 2, output_tokens: 9000 }, content },
  });
  const turns = tx.claudeTurns([
    { type: 'user', uuid: 'h1', timestamp: iso(0), origin: { kind: 'human' }, promptId: 'p1', message: { content: 'refactor it' } },
    block('msg_1', 1, [{ type: 'thinking', thinking: '' }]),
    block('msg_1', 2, [{ type: 'text', text: 'On it.' }]),
    block('msg_1', 3, [{ type: 'tool_use', id: 'toolu_1', name: 'Bash' }]),
    { type: 'user', timestamp: iso(4), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } },
    {
      type: 'user',
      timestamp: iso(5),
      isCompactSummary: true,
      message: { content: 'This session is being continued from a previous conversation.' },
    },
    block('msg_2', 6, [{ type: 'text', text: 'Done.' }]),
    {
      type: 'user',
      timestamp: iso(3600),
      origin: { kind: 'task-notification', producer: 'session-task' },
      message: { content: '<task-notification>a background task finished</task-notification>' },
    },
    block('msg_3', 3601, [{ type: 'tool_use', id: 'toolu_2', name: 'Read' }]),
    { type: 'user', timestamp: iso(7200), message: { content: '<command-name>/model</command-name>' } },
    block('msg_4', 7201, [{ type: 'text', text: 'Set model.' }]),
  ]);
  assert.equal(turns.length, 1, 'a compaction summary, a notification and a slash command are not requests');
  const [t] = turns;
  assert.equal(t.outputTokens, 18_000, 'msg_1 counted once over its three lines');
  assert.equal(t.usage.inputTokens, 4);
  assert.equal(t.toolCalls, 1, 'the tool call after the notification is no typed request’s work');
  assert.equal(t.durationMs, 6000);
  assert.equal(t.answer, 'Done.');
});

test('codexTurns: the turns a person started, by turn id', () => {
  const turns = tx.codexTurns(
    [
      {},
      { payload: { type: 'x' } },
      { type: 'turn_context', payload: { turn_id: 'a', model: 'gpt-6.2-sol', effort: 'xhigh' } },
      { type: 'turn_context', payload: { turn_id: 'a', model: 7 } },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'task_started', started_at: 100 } },
      { type: 'token_usage_record', payload: { turn_id: 'a', usage: { input_tokens: 50, cached_input_tokens: 20, output_tokens: 9 } } },
      { type: 'token_usage_record', payload: { turn_id: 'a' } },
      {
        type: 'event_msg',
        payload: { turn_id: 'a', type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: ' go ' }] } },
      },
      {
        type: 'event_msg',
        payload: { turn_id: 'a', type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'steer' }] } },
      },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'item_completed', item: { type: 'CommandExecution' } } },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'item_completed', item: { type: 'Reasoning' } } },
      {
        type: 'event_msg',
        payload: { turn_id: 'a', type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'done' }] } },
      },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'item_completed', item: { type: 'AgentMessage', content: [] } } },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'task_complete', duration_ms: 500, error: { message: 'x' } } },
      { type: 'event_msg', payload: { turn_id: 'a', type: 'token_count' } },
      { type: 'event_msg', timestamp: iso(5), payload: { turn_id: 'b', type: 'task_started' } },
      { type: 'event_msg', timestamp: iso(6), payload: { turn_id: 'b', type: 'item_completed' } },
      { type: 'event_msg', payload: { turn_id: 'b', type: 'turn_aborted', reason: 'interrupted', duration_ms: 70 } },
      { type: 'event_msg', payload: { turn_id: 'c', type: 'task_complete' } },
      { type: 'event_msg', payload: { turn_id: 'c', type: 'turn_aborted', reason: 'replaced' } },
      {
        type: 'event_msg',
        timestamp: iso(9),
        payload: { turn_id: 'c', type: 'item_completed', item: { type: 'UserMessage', content: 'typed' } },
      },
    ],
    { session: 'roll' },
  );
  assert.equal(turns.length, 2, 'b has no request');
  const [a, c] = turns;
  assert.equal(a.text, 'go');
  assert.equal(a.model, 'gpt-6.2-sol');
  assert.equal(a.effort, 'xhigh');
  assert.equal(a.at, 100_000);
  assert.deepEqual(a.usage, { inputTokens: 30, outputTokens: 9, cachedReadTokens: 20, cachedWriteTokens: 0 });
  assert.equal(a.toolCalls, 1);
  assert.equal(a.answer, 'done');
  assert.equal(a.error, true);
  assert.equal(a.durationMs, 500);
  assert.equal(c.text, 'typed');
  assert.equal(c.at, Date.parse(iso(9)));
  assert.equal(c.durationMs, null);
  assert.equal(c.interrupted, false);
  const b = tx.codexTurns([
    { type: 'event_msg', timestamp: iso(5), payload: { turn_id: 'b', type: 'task_started' } },
    { type: 'event_msg', payload: { turn_id: 'b', type: 'item_completed', item: { type: 'UserMessage', content: 'hi' } } },
    { type: 'event_msg', payload: { turn_id: 'b', type: 'turn_aborted', reason: 'interrupted', duration_ms: 70 } },
  ])[0];
  assert.equal(b.at, Date.parse(iso(5)));
  assert.equal(b.interrupted, true);
  assert.equal(b.durationMs, 70);
});

test('codexTurns leaves out turns a goal or an automation started, and a subagent’s rollout', () => {
  const started = (id: string, trigger: unknown) => ({
    type: 'event_msg',
    payload: { type: 'task_started', turn_id: id, started_at: 1, turn_attribution: { turn_id: id, turn_trigger: trigger } },
  });
  const asked = (id: string, text: string) => ({
    type: 'event_msg',
    payload: { type: 'item_completed', turn_id: id, item: { type: 'UserMessage', content: [{ type: 'text', text, text_elements: [] }] } },
  });
  const turns = tx.codexTurns([
    { type: 'session_meta', payload: { id: 'r', source: 'vscode', originator: 'sage_codex_desktop' } },
    started('typed', 'composer'),
    asked('typed', 'fix the test'),
    started('beat', 'automation_heartbeat_scheduled'),
    asked('beat', '<heartbeat><automation id="x"/></heartbeat>'),
    started('goal', 'goal'),
    asked('goal', 'keep going'),
    started('old', null),
    asked('old', 'older Codex names no trigger'),
  ]);
  assert.deepEqual(
    turns.map((t: any) => t.id),
    ['typed', 'old'],
  );
  const sub = tx.codexTurns([
    { type: 'session_meta', payload: { id: 's', source: { subagent: { thread_spawn: { parent_thread_id: 'p', depth: 1 } } } } },
    started('t', 'composer'),
    asked('t', 'review the worktrees'),
  ]);
  assert.deepEqual(sub, [], "a subagent's requests come from its parent agent");
});

test('readJsonl, transcriptFiles and collectTurns read the newest sessions of each harness', async () => {
  const root = scratch();
  const claude = path.join(root, 'claude');
  const codex = path.join(root, 'codex');
  fs.mkdirSync(path.join(claude, 'p', 'subagents'), { recursive: true });
  fs.mkdirSync(path.join(codex, '2026'), { recursive: true });
  const now = Date.now();
  const user = (text: string, at: number) =>
    JSON.stringify({ type: 'user', uuid: text, timestamp: new Date(at).toISOString(), message: { content: text } });
  const reply = JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [] } });
  fs.writeFileSync(
    path.join(claude, 'p', 'new.jsonl'),
    [user('newer', now - 1000), reply, '', '{"type":"user" broken', '{"type":"other"}'].join('\n'),
  );
  fs.writeFileSync(
    path.join(claude, 'p', 'mid.jsonl'),
    [user('middle', now - 2000), reply, user('too old', now - 90 * 86_400_000)].join('\n'),
  );
  fs.utimesSync(path.join(claude, 'p', 'mid.jsonl'), new Date(now - 60_000), new Date(now - 60_000));
  fs.writeFileSync(path.join(claude, 'p', 'subagents', 'agent.jsonl'), user('subagent', now));
  fs.writeFileSync(path.join(claude, 'p', 'notes.txt'), 'x');
  const old = path.join(claude, 'p', 'old.jsonl');
  fs.writeFileSync(old, user('old file', now - 1000));
  fs.utimesSync(old, new Date(now - 90 * 86_400_000), new Date(now - 90 * 86_400_000));
  fs.writeFileSync(
    path.join(codex, '2026', 'roll.jsonl'),
    [
      JSON.stringify({ type: 'event_msg', payload: { turn_id: 'k', type: 'task_started', started_at: Math.floor(now / 1000) } }),
      JSON.stringify({
        type: 'event_msg',
        payload: { turn_id: 'k', type: 'item_completed', item: { type: 'UserMessage', content: 'codex ask' } },
      }),
      JSON.stringify({ type: 'session_meta', payload: { turn_id: 'k' } }),
    ].join('\n'),
  );
  const since = now - 30 * 86_400_000;
  assert.deepEqual(tx.transcriptFiles(path.join(root, 'missing'), since), []);
  assert.throws(() => tx.transcriptFiles(path.join(claude, 'p', 'notes.txt'), since), /ENOTDIR/, 'only a missing folder is no transcripts');
  const files = tx.transcriptFiles(claude, since).map((f: string) => path.basename(f));
  assert.deepEqual(files.sort(), ['mid.jsonl', 'new.jsonl']);
  const bad: string[] = [];
  const onBad = (file: string, error: unknown) => bad.push(`${path.basename(file)}: ${(error as Error).name}`);
  const turns = await tx.collectTurns({ claudeDir: claude, codexDir: codex, since, limit: 1, onBad });
  assert.deepEqual(
    turns.map((t: any) => t.text),
    ['newer', 'codex ask'],
    'the newest session of each harness, oldest turn first',
  );
  assert.deepEqual(bad, ['new.jsonl: SyntaxError'], 'a line that is not JSON is reported, not dropped silently');
  const both = await tx.collectTurns({ claudeDir: claude, codexDir: null, since, limit: 10, onBad });
  assert.deepEqual(
    both.map((t: any) => t.text),
    ['middle', 'newer'],
  );
});
