// The fake ACP agent's card steps (tests/fixtures/fake-acp-agent.mjs): a command's permission request and a new file's diff.
//   PERMITCMD <w>   a permission request for an execute tool call of `echo <w>`
//   FORM            elicitation/create with a choice, a checkbox, a text field and a list; the answer comes back as [form: …]
//   NEWFILE <path>  an edit tool call that creates <path> with two lines and a final newline (a diff with an empty old text, as opencode sends one)
import { randomUUID } from 'node:crypto';

/**
 * Runs the card steps the prompt asks for. Returns 'cancelled' when the turn was cancelled while a request waited.
 * @param {{ text: string, sessionId: string, update: (u: object) => void, ask: (m: string, p: object) => Promise<any>, run: { cancelled: boolean }, options: object[], allow: string | undefined }} c
 */
export async function cardSteps({ text, sessionId, update, ask, run, options, allow }) {
  const cmd = /PERMITCMD (\S+)/.exec(text);
  if (cmd) {
    const toolCallId = `call-${randomUUID()}`;
    const toolCall = { toolCallId, title: 'Run command', kind: 'execute', status: 'pending', rawInput: { command: `echo ${cmd[1]}` } };
    update({ sessionUpdate: 'tool_call', ...toolCall });
    const res = await ask('session/request_permission', { sessionId, toolCall, options }).catch(() => null);
    if (run.cancelled || res?.outcome?.outcome === 'cancelled') return 'cancelled';
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: res?.outcome?.optionId === allow ? 'completed' : 'failed' });
  }
  const file = /NEWFILE (\S+)/.exec(text);
  if (file) {
    const toolCallId = `call-${randomUUID()}`;
    update({
      sessionUpdate: 'tool_call',
      toolCallId,
      title: `Write ${file[1]}`,
      kind: 'edit',
      status: 'in_progress',
      locations: [{ path: file[1] }],
    });
    const diff = { type: 'diff', path: file[1], oldText: '', newText: 'first line\nsecond line\n' };
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [diff] });
  }
  if (/\bFORM\b/.test(text)) {
    const requestedSchema = {
      type: 'object',
      properties: {
        env: { type: 'string', title: 'Environment', enum: ['staging', 'production'] },
        confirm: { type: 'boolean', title: 'Confirm' },
        note: { type: 'string', title: 'Note' },
      },
      required: ['env'],
    };
    const res = await ask('elicitation/create', { sessionId, mode: 'form', message: 'Where should it go?', requestedSchema }).catch(
      () => null,
    );
    if (run.cancelled) return 'cancelled';
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `[form: ${JSON.stringify(res)}] ` } });
  }
  return null;
}
