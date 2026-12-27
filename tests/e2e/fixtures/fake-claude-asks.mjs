// What the fake Claude CLI asks the app mid-turn, as the CLI's control requests do: an MCP form, a multi-select question and a tool approval to deny.
//   - "ELICIT": an MCP form (elicitation) for a workspace;
//   - "ASKMULTI": a multiSelect AskUserQuestion over three files;
//   - "ASKMD": an AskUserQuestion whose question and options hold inline Markdown;
//   - "ASKTWO": two single-choice questions in one AskUserQuestion;
//   - "DENYME": a WebFetch approval;
//   - "ASKPAIR": two WebFetch approvals asked at once, so two approval cards queue in the chat;
//   - "SAFETYASK": a Bash approval in any mode, with a description and Claude Code's own reason, as its shell-parse safety check asks;
//   - "READASK": a Bash approval for `git status`, a command that only reads;
//   - "LONGLINK" / "LONGPATH" / "LONGOPTION": a link to open, a command and a question, each holding a very long word with no break in it.
// Each answer is logged ({kind: 'elicitation' | 'question' | 'denial'}) and comes back as a suffix for the reply.
import { randomUUID } from 'node:crypto';
import { cliFromShell } from './fake-claude-shell.mjs';
import { SAFETY_REASON } from './fake-turn-details.mjs';

const toolUseId = () => `toolu_fake_${randomUUID().slice(0, 8)}`;

/**
 * @param {string} text the turn's prompt
 * @param {{ askSdk: (request: object) => Promise<any>, log: (entry: object) => void }} cli
 * @returns {Promise<string>} what goes after the reply
 */
export async function askTheApp(text, { askSdk, log }) {
  let reply = cliFromShell(text); // CLISHELL / CLIDETACH: `mopilot` from the CLI's own shell (fake-claude-shell.mjs)
  if (text.includes('ELICIT')) {
    const r = (
      await askSdk({
        subtype: 'elicitation',
        mcp_server_name: 'fake-mcp',
        message: 'Which workspace?',
        mode: 'form',
        requested_schema: { type: 'object', properties: { workspace: { type: 'string', title: 'Workspace' } } },
      })
    )?.response;
    log({ kind: 'elicitation', response: r });
    reply += ` [elicitation: ${r?.action}]`;
  }
  if (text.includes('ASKMULTI')) {
    const input = {
      questions: [
        {
          question: 'Which files?',
          header: 'Files',
          multiSelect: true,
          options: [
            { label: 'a.ts', description: '' },
            { label: 'b.ts', description: '' },
            { label: 'c.ts', description: '' },
          ],
        },
      ],
    };
    const r = (
      await askSdk({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: toolUseId(), permission_suggestions: [] })
    )?.response;
    log({ kind: 'question', response: r });
    reply += ` [answers: ${JSON.stringify(r?.updatedInput?.answers ?? null)}]`;
  }
  if (text.includes('ASKTWO')) {
    const one = (question, header, ...labels) => ({
      question,
      header,
      multiSelect: false,
      options: labels.map((label) => ({ label, description: '' })),
    });
    const input = { questions: [one('Which colour?', 'Colour', 'red', 'blue'), one('Which size?', 'Size', 'small', 'large')] };
    const r = (
      await askSdk({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: toolUseId(), permission_suggestions: [] })
    )?.response;
    log({ kind: 'question', response: r });
    reply += ' [asked]';
  }
  if (text.includes('ASKMD')) {
    const input = {
      questions: [
        {
          question: 'Run `npm test` **now**?',
          header: 'Tests',
          multiSelect: false,
          options: [
            { label: '**Yes**, run it', description: 'Runs `npm test`, see [the docs](https://example.com)' },
            { label: '1. *Later*', description: '' },
          ],
        },
      ],
    };
    const r = (
      await askSdk({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: toolUseId(), permission_suggestions: [] })
    )?.response;
    log({ kind: 'question', response: r });
    reply += ' [asked]';
  }
  if (text.includes('DENYME')) {
    const r = (
      await askSdk({
        subtype: 'can_use_tool',
        tool_name: 'WebFetch',
        input: { url: 'https://example.test/' },
        tool_use_id: toolUseId(),
        permission_suggestions: [],
      })
    )?.response;
    log({ kind: 'denial', response: r });
    reply += ` [${r?.behavior}: ${r?.message ?? ''}]`;
  }
  if (text.includes('ASKPAIR')) {
    const ask = (url) =>
      askSdk({ subtype: 'can_use_tool', tool_name: 'WebFetch', input: { url }, tool_use_id: toolUseId(), permission_suggestions: [] });
    const both = await Promise.all([ask('https://one.test/'), ask('https://two.test/')]);
    reply += ` [pair: ${both.map((r) => r?.response?.behavior).join(',')}]`;
  }
  if (text.includes('SAFETYASK')) {
    const r = (
      await askSdk({
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: "python3 -I - <<'EOF'\nprint('$(x)')\nEOF", description: 'Rewrite basic picker tests and run' },
        tool_use_id: toolUseId(),
        permission_suggestions: [],
        description: 'Rewrite basic picker tests and run',
        decision_reason: SAFETY_REASON,
      })
    )?.response;
    log({ kind: 'safety', response: r });
    reply += ` [safety: ${r?.behavior}]`;
  }
  if (text.includes('READASK')) {
    const r = (
      await askSdk({
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: 'git status' },
        tool_use_id: toolUseId(),
        permission_suggestions: [],
      })
    )?.response;
    log({ kind: 'read', response: r });
    reply += ` [read: ${r?.behavior}]`;
  }
  const long = 'a-very-long-unbroken-name-'.repeat(12);
  if (text.includes('LONGLINK')) {
    const request = { subtype: 'elicitation', mcp_server_name: 'fake-mcp', mode: 'url', url: `https://example.test/${long}?code=${long}` };
    const r = (await askSdk({ ...request, message: 'Sign in to go on', elicitation_id: toolUseId() }))?.response;
    reply += ` [link: ${r?.action}]`;
  }
  if (text.includes('LONGPATH')) {
    const r = (
      await askSdk({
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: `cat /${long}/${long}.ts`, description: `Read /${long}` },
        tool_use_id: toolUseId(),
        permission_suggestions: [],
        description: `Read /${long}`,
        decision_reason: SAFETY_REASON,
      })
    )?.response;
    reply += ` [path: ${r?.behavior}]`;
  }
  if (text.includes('LONGOPTION')) {
    const option = (label) => ({ label, description: `/${long}` });
    const input = {
      questions: [{ question: `Which of /${long}?`, header: 'Folder', multiSelect: false, options: [option(long), option('none')] }],
    };
    const r = (
      await askSdk({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: toolUseId(), permission_suggestions: [] })
    )?.response;
    reply += ` [option: ${Object.values(r?.updatedInput?.answers ?? {}).join() === long}]`;
  }
  return reply;
}
