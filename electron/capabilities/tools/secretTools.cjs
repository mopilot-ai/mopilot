// request_secret for chats on any harness: the person types a secret into a card, and the agent gets only its name and file.
'use strict';
const { ToolError } = require('../contract/registry.cjs');
const { secretName, secretNote } = require('../../../shared/secretShape.mjs');
const { toolAdder } = require('./hostToolKit.cjs');

/**
 * @param {any} registry
 * @param {object} o
 * @param {(ctx: any) => string | null} o.owner
 * @param {(chatId: string) => boolean} o.onMachine whether the chat runs on a Host, where this file can't go
 * @param {{ request(chatId: string, name: string, reason: string, signal: AbortSignal | null): Promise<{ name: string, path: string } | null> }} o.requests
 */
function registerSecretTools(registry, { owner, onMachine, requests }) {
  return toolAdder(registry, owner)(
    'request_secret',
    'Ask the person for a secret (an API key, token or password) without it passing through this conversation. They type it into a masked field; you get only a name and the path of a private file holding it. Read the file inside a command and never print it. Use this instead of asking for a secret in chat.',
    {
      name: { type: 'string', description: 'A short name such as OPENAI_API_KEY (letters, digits, _)' },
      reason: { type: 'string', description: 'One sentence: what it is needed for' },
    },
    ['name', 'reason'],
    async (args, chatId, ctx) => {
      if (onMachine(chatId)) throw new ToolError("This chat runs on another machine, where a secret can't be saved yet", 'unsupported');
      const name = secretName(args.name);
      if (!name) throw new ToolError('Give the secret a name', 'bad_name');
      const given = await requests.request(chatId, name, String(args.reason ?? '').slice(0, 300), ctx.signal ?? null);
      if (!given) return { declined: true, message: `The person declined to give ${name}. Don't ask for it again now.` };
      return { name: given.name, path: given.path, message: secretNote([given]) };
    },
  );
}

module.exports = { registerSecretTools };
