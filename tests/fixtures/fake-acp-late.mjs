// The fake ACP agent's work after a prompt ended (tests/fixtures/fake-acp-agent.mjs), with no prompt running:
//   LATE           a tool call, then a permission request
//   WAKE [<file>]  opencode 2.x's woken session (a finished background shell wakes it): a shell call, an edit of <file> (one
//                  line added) sent as a whole-file diff block, then a reply
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

/**
 * @typedef {{ sessionId: string, notify: (method: string, params: object) => void, ask: (method: string, params: object) => Promise<any>,
 *   log: (entry: object) => void, options: object[], stepMs: number }} After
 */

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** A tool call, then a permission request. @param {After} a */
export async function late({ sessionId, notify, ask, log, options }) {
  const toolCallId = `call-${randomUUID()}`;
  const toolCall = { toolCallId, title: 'Late action', kind: 'execute', status: 'pending', rawInput: { command: 'touch late' } };
  notify('session/update', { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } });
  const res = await ask('session/request_permission', { sessionId, toolCall, options }).catch(() => null);
  log({ kind: 'latePermit', outcome: res?.outcome ?? null });
}

/** A shell call, an edit of `file` as a whole-file diff block, then a reply. @param {After & { file?: string }} a */
export async function wake({ sessionId, notify, log, stepMs, file }) {
  const update = (/** @type {object} */ u) => notify('session/update', { sessionId, update: u });
  const shell = `call-${randomUUID()}`;
  update({ sessionUpdate: 'tool_call', toolCallId: shell, title: 'gh pr checks', kind: 'execute', status: 'pending' });
  await sleep(stepMs);
  update({ sessionUpdate: 'tool_call_update', toolCallId: shell, status: 'completed', rawOutput: { output: 'all checks passed' } });
  if (file) {
    const old = fs.readFileSync(file, 'utf8');
    const now = old.replace('line 10\n', 'line 10\nwoken\n');
    fs.writeFileSync(file, now);
    const edit = `call-${randomUUID()}`;
    update({
      sessionUpdate: 'tool_call',
      toolCallId: edit,
      title: `Edit ${file}`,
      kind: 'edit',
      status: 'in_progress',
      locations: [{ path: file }],
    });
    update({
      sessionUpdate: 'tool_call_update',
      toolCallId: edit,
      status: 'completed',
      content: [{ type: 'diff', path: file, oldText: old, newText: now }],
    });
  }
  await sleep(stepMs);
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'fake-acp woke: checks passed' } });
  log({ kind: 'woke' });
}
