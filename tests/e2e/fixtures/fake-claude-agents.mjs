// The fake CLI's background agents: "BGTASK <what>" launches one, and "BGRESUME <what>" launches one that a SendMessage call
// resumes, reported as the real CLI reports it (the task keeps the agent id and names the SendMessage call).
import { randomUUID } from 'node:crypto';

/** @param {{ sessionId: string, send: (msg: object) => void, resolvedModel: () => string, tasks: Map<string, object>, level: () => void }} cli */
export function createFakeBackgroundAgents({ sessionId, send, resolvedModel, tasks, level }) {
  /**
   * "BGTASK <what>": an Agent tool call that runs in the background. Its sub-agent reports a step
   * and a progress summary, then keeps running until stop_task (or an interrupt without the
   * perTaskStopAffordance declaration) ends it.
   */
  function startBackgroundAgent(what, resumed = false) {
    const base = { session_id: sessionId };
    const launchId = `toolu_fake_${randomUUID().slice(0, 8)}`;
    // a resumed agent's task is its agent id, and names the SendMessage call that resumed it
    const id = resumed ? `a${randomUUID().replace(/-/g, '').slice(0, 16)}` : `task_${randomUUID().slice(0, 6)}`;
    const toolUseId = resumed ? `toolu_fake_send_${randomUUID().slice(0, 8)}` : launchId;
    const description = `Explore ${what}`;
    const message = {
      id: `msg_fake_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      type: 'message',
      role: 'assistant',
      model: resolvedModel(),
      content: [
        { type: 'tool_use', id: launchId, name: 'Agent', input: { description, prompt: `look at ${what}`, run_in_background: true } },
      ],
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    send({ type: 'assistant', message, parent_tool_use_id: null, ...base, uuid: randomUUID() });
    if (resumed) resumeByMessage(base, launchId, id, toolUseId);
    tasks.set(id, { description, toolUseId });
    level();
    send({
      type: 'system',
      subtype: 'task_started',
      task_id: id,
      tool_use_id: toolUseId,
      description,
      task_type: 'local_agent',
      subagent_type: 'general-purpose',
      is_backgrounded: true,
      ...base,
      uuid: randomUUID(),
    });
    const sub = {
      id: `msg_fake_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      type: 'message',
      role: 'assistant',
      model: resolvedModel(),
      content: [
        {
          type: 'tool_use',
          id: `toolu_fake_${randomUUID().slice(0, 8)}`,
          name: 'Read',
          input: { file_path: `${process.cwd()}/README.md` },
        },
      ],
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    send({ type: 'assistant', message: sub, parent_tool_use_id: toolUseId, ...base, uuid: randomUUID() });
    send({
      type: 'system',
      subtype: 'task_progress',
      task_id: id,
      tool_use_id: toolUseId,
      description,
      usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 },
      last_tool_name: 'Read',
      summary: `Reading ${what}`,
      ...base,
      uuid: randomUUID(),
    });
    if (resumed) return;
    const content = [{ type: 'tool_result', tool_use_id: toolUseId, content: `Async agent launched (${id})` }];
    send({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...base, uuid: randomUUID() });
  }

  /** The launched agent's result (its agent id in the real CLI's trailer), then the SendMessage call that resumes it. */
  function resumeByMessage(base, launchId, agentId, sendId) {
    const result = (id, text) =>
      send({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] },
        parent_tool_use_id: null,
        ...base,
        uuid: randomUUID(),
      });
    result(launchId, `Async agent launched successfully.\nagentId: ${agentId} (internal ID - do not mention to user.)`);
    const message = {
      id: `msg_fake_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      type: 'message',
      role: 'assistant',
      model: resolvedModel(),
      content: [{ type: 'tool_use', id: sendId, name: 'SendMessage', input: { to: agentId, message: 'Resume your task' } }],
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    send({ type: 'assistant', message, parent_tool_use_id: null, ...base, uuid: randomUUID() });
    result(sendId, JSON.stringify({ success: true, message: `Resuming agent ${agentId}`, resumedAgentId: agentId }));
  }

  return { startBackgroundAgent };
}
