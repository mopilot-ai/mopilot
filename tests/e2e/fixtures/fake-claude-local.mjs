// The fake Claude CLI's local commands, read the way the real CLI reads them: a message runs as the CLI's own command
// when its string content, or its last text block, starts with "/", untrimmed (CLI 2.1.311). /clear empties the
// conversation and the model never sees it. /compact runs the way Claude Code 2.1.295 and 2.1.353 run it (below); "/compact FAIL",
// or a ".fake-compact-fail" file in the login's folder, makes it fail with the CLI's own words; a ".fake-compact-slow" file makes it
// take five seconds, so a spec can look at the running row.
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs `msg` as a local command when the real CLI would; true (or a promise of it, for /compact) when it did: the turn is over.
 * @param {any} msg the stream-json user line
 * @param {{ log: (e: object) => void, init: () => void, send: (m: object) => void, result: Function, sessionId: string, uuid: () => string, record?: Function, configDir?: string, sleep?: (ms: number) => Promise<void> }} cli
 */
export function runLocalCommand(msg, cli) {
  const c = msg.message?.content;
  const last = Array.isArray(c) ? c.at(-1) : null;
  const text = typeof c === 'string' ? c : last?.type === 'text' ? last.text : null;
  if (text !== null && /^\/compact(?:\s|$)/.test(text)) return compact(msg, text, cli);
  if (text === null || !/^\/clear(?:\s|$)/.test(text)) return false;
  cli.log({ kind: 'local', command: 'clear' });
  cli.init();
  cli.send({
    type: 'system',
    subtype: 'local_command_output',
    content: '',
    parent_tool_use_id: null,
    session_id: cli.sessionId,
    uuid: cli.uuid(),
  });
  cli.result(Date.now(), false, '', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  return true;
}

const NOT_ENOUGH = 'Not enough messages to compact.';
const SUMMARY =
  'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier part of the conversation.';

/** What the CLI answers /compact with: the live stream in its own order, and the transcript lines it writes. */
async function compact(msg, text, cli) {
  const { send, record, sessionId } = cli;
  const base = { session_id: sessionId, parent_tool_use_id: null };
  const started = Date.now();
  const failing = /^\/compact\s+FAIL\b/.test(text) || (cli.configDir && fs.existsSync(path.join(cli.configDir, '.fake-compact-fail')));
  cli.log({ kind: 'local', command: 'compact', failing: !!failing });
  send({ type: 'system', subtype: 'status', status: 'compacting', ...base, uuid: cli.uuid() });
  if (cli.configDir && cli.sleep && fs.existsSync(path.join(cli.configDir, '.fake-compact-slow'))) await cli.sleep(5000);
  if (failing) {
    send({
      type: 'system',
      subtype: 'status',
      status: null,
      compact_result: 'failed',
      compact_error: NOT_ENOUGH,
      ...base,
      uuid: cli.uuid(),
    });
    cli.result(started, true, NOT_ENOUGH, {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    return true;
  }
  const boundary = cli.uuid();
  const summary = cli.uuid();
  const output = cli.uuid();
  send({ type: 'system', subtype: 'status', status: null, compact_result: 'success', ...base, uuid: cli.uuid() });
  cli.init();
  const meta = {
    trigger: 'manual',
    pre_tokens: 300000,
    post_tokens: 21000,
    cumulative_dropped_tokens: 279000,
    duration_ms: Date.now() - started,
  };
  send({ type: 'system', subtype: 'compact_boundary', compact_metadata: meta, logical_parent_uuid: null, ...base, uuid: boundary });
  send({ type: 'user', message: { role: 'user', content: SUMMARY }, isSynthetic: true, isReplay: false, ...base, uuid: summary });
  const stdout = '<local-command-stdout>Compacted </local-command-stdout>';
  send({ type: 'user', message: { role: 'user', content: stdout }, isReplay: true, ...base, uuid: output });
  // the transcript, as the CLI writes it: the boundary (no parent), the summary under it, the command's caveat, the command itself with the client's id, its output
  // joined to what it folded away, as the real CLI's is: a chat read back finds its earlier turns through logicalParentUuid
  record?.('system', (last) => ({
    subtype: 'compact_boundary',
    uuid: boundary,
    parentUuid: null,
    logicalParentUuid: last,
    content: 'Conversation compacted',
    isMeta: false,
    level: 'info',
    compactMetadata: {
      trigger: 'manual',
      preTokens: 300000,
      postTokens: 21000,
      durationMs: meta.duration_ms,
      cumulativeDroppedTokens: 279000,
    },
  }));
  record?.('user', { uuid: summary, message: { role: 'user', content: SUMMARY }, isVisibleInTranscriptOnly: true, isCompactSummary: true });
  // the command and its caveat carry the time it was sent, its output the time it was done
  const timestamp = new Date(started).toISOString();
  record?.('user', {
    uuid: cli.uuid(),
    isMeta: true,
    timestamp,
    message: {
      role: 'user',
      content:
        '<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>',
    },
  });
  record?.('user', {
    uuid: msg.uuid || cli.uuid(),
    timestamp,
    message: {
      role: 'user',
      content:
        '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>',
    },
  });
  record?.('user', { uuid: output, message: { role: 'user', content: stdout } });
  send({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 1,
    duration_api_ms: 0,
    num_turns: 0,
    result: '',
    stop_reason: null,
    session_id: sessionId,
    total_cost_usd: 0,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: {},
    permission_denials: [],
    uuid: cli.uuid(),
  });
  return true;
}
