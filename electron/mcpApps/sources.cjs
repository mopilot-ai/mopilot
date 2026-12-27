// Where a tool with a page comes from, one adapter each: MoPilot's gateway (every agent), Claude Code's own servers and Codex's own. Each says what a completed call's page is, and reaches that same server again for the card.
const crypto = require('node:crypto');
const { resourceUriOf, visibilityOf, resultOf, stableJson } = require('../../shared/mcpApps.mjs');
const { noteIgnored } = require('../ignored.cjs');

/** The server is not there to ask: removed, changed since, not connected, or its agent's session ended. */
class Gone extends Error {}

/** A server's launch or address, so a card never talks to another program under the same name. */
const fingerprint = (/** @type {any} */ c) =>
  crypto
    .createHash('sha256')
    .update(stableJson({ type: c?.type, command: c?.command, args: c?.args, url: c?.url, name: c?.name, scope: c?.scope }))
    .digest('hex');

/** The name a tool call carries for a server or tool in Claude Code. */
const plain = (/** @type {unknown} */ name) => String(name).replace(/[^A-Za-z0-9_-]/g, '_');

/** The page's view of a tool. */
const toolDef = (/** @type {string} */ name, /** @type {any} */ t) => ({
  name,
  description: typeof t?.description === 'string' ? t.description : undefined,
  inputSchema: t?.inputSchema ?? { type: 'object' },
  annotations: t?.annotations,
});

const textError = (/** @type {string} */ text) => ({ content: [{ type: 'text', text }], isError: true });

/** Claude Code's status says a tool only reads as `readOnly`; a page is told the protocol's own hint names. */
const hints = (/** @type {any} */ a) => a && { readOnlyHint: a.readOnly, destructiveHint: a.destructive, openWorldHint: a.openWorld };

/** MoPilot's gateway: the call was claimed from what the gateway itself returned (capture). */
function gatewaySource(/** @type {any} */ live) {
  const running = (/** @type {string} */ key) => {
    const r = live.gateway?.upstreams.get(key);
    return r?.status === 'ready' ? r : null;
  };
  return {
    /** @param {{ key: string, epoch: number, tool: any, args: unknown, answer: unknown }} entry */
    found(entry) {
      const r = running(entry.key);
      if (!r || r.epoch !== entry.epoch) return null;
      return {
        source: { kind: /** @type {const} */ ('gateway'), server: entry.key, fingerprint: fingerprint(r.server.launch) },
        server: r.server.name,
        tool: toolDef(entry.tool.name, entry.tool),
        uri: entry.tool.ui,
        arguments: entry.args,
        result: resultOf(entry.answer),
        read: () => live.gateway.upstreams.read(entry.key, entry.epoch, entry.tool.ui),
      };
    },
    /** @param {string} chatId @param {import('./store.cjs').Card} card */
    async reach(chatId, card) {
      const key = card.source.server;
      const r = running(key);
      if (!r || !live.gateway.offer?.visible(chatId, key) || fingerprint(r.server.launch) !== card.source.fingerprint) return null;
      const { epoch } = r;
      const find = (/** @type {string} */ name) => r.tools.find((/** @type {any} */ t) => t.name === name && !t.blocked) ?? null;
      return {
        serverResources: true,
        tool: (/** @type {string} */ name) => {
          const t = find(name);
          return t && { readOnly: t.readOnly, app: t.app };
        },
        read: (/** @type {string} */ uri) => live.gateway.upstreams.read(key, epoch, uri),
        async call(/** @type {string} */ name, /** @type {unknown} */ args, /** @type {AbortSignal} */ signal) {
          try {
            return resultOf(await live.gateway.offer.callForApp(key, epoch, name, args, signal));
          } catch (error) {
            if (running(key)?.epoch !== epoch) throw new Gone();
            return textError(`The server didn't answer (${String(/** @type {any} */ (error)?.code ?? 'failed').slice(0, 32)})`);
          }
        },
        async rules(/** @type {string} */ name) {
          const d = await live.gateway.policy.decide(chatId, { connector: key, tool: name, readOnly: find(name)?.readOnly === true });
          // an ask no rule made is the default for a tool that changes things: the card's own question covers it
          return { deny: d.stance === 'block', ask: d.stance === 'ask' && d.why !== 'default', allow: d.stance === 'allow' };
        },
      };
    },
  };
}

/** Whether a Claude permission rule names this tool: the server, all of its tools, or a pattern with `*`. */
function ruleNames(/** @type {string} */ rule, /** @type {string} */ server, /** @type {string} */ tool) {
  const full = `mcp__${server}__${tool}`;
  if (rule === `mcp__${server}` || rule === full) return true;
  if (!rule.includes('*')) return false;
  return new RegExp(
    `^${rule
      .split('*')
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  ).test(full);
}

/** Claude Code's own MCP servers, asked through the chat's running session. */
function claudeSource(/** @type {any} */ live) {
  /** a chat's servers that are MoPilot's own, which have no pages: not asked about again */
  const own = new Set();
  const ask = (/** @type {string} */ key, /** @type {object} */ arg) => live.claudeTurns.api.control(key, 'mcpApps', arg);
  const servers = async (/** @type {string} */ key) => {
    const list = await ask(key, { op: 'status' });
    return Array.isArray(list) ? list : [];
  };
  return {
    /** @param {any} item @param {{ key: string }} ref */
    async found(item, ref, /** @type {unknown} */ structured) {
      const mine = `${ref.key}\n${item.server}`;
      if (own.has(mine)) return null;
      const server = (await servers(ref.key)).find((s) => plain(s.name) === item.server && s.status === 'connected');
      if (server?.config?.type === 'sdk') own.add(mine);
      if (!server || server.config?.type === 'sdk') return null;
      const tool = server.tools?.find((/** @type {any} */ t) => t.name === item.tool || plain(t.name) === item.tool);
      const uri = resourceUriOf(tool?._meta);
      if (!uri) return null;
      const result = resultOf(item.result);
      if (structured && typeof structured === 'object') result.structuredContent = /** @type {Record<string, unknown>} */ (structured);
      return {
        source: { kind: /** @type {const} */ ('claude'), server: server.name, fingerprint: fingerprint(server.config ?? server) },
        server: server.name,
        tool: toolDef(tool.name, { ...tool, annotations: hints(tool.annotations) }),
        uri,
        arguments: item.arguments,
        result,
        read: async () => (await ask(ref.key, { op: 'read', server: server.name, uri }))?.contents,
      };
    },
    /** @param {string} _chatId @param {import('./store.cjs').Card} card @param {{ key: string }} ref */
    async reach(_chatId, card, ref) {
      const name = card.source.server;
      const server = (await servers(ref.key)).find((s) => s.name === name && s.status === 'connected');
      if (!server || fingerprint(server.config ?? server) !== card.source.fingerprint) return null;
      const find = (/** @type {string} */ n) => server.tools?.find((/** @type {any} */ t) => t.name === n) ?? null;
      return {
        serverResources: false,
        tool: (/** @type {string} */ n) => {
          const t = find(n);
          return t && { readOnly: t.annotations?.readOnly === true, app: visibilityOf(t._meta).includes('app') };
        },
        // the CLI reads only ui:// addresses for a host
        async read(/** @type {string} */ uri) {
          if (!uri.startsWith('ui://')) throw new Error('Claude Code only reads a card’s own pages');
          return (await ask(ref.key, { op: 'read', server: name, uri }))?.contents;
        },
        async call(/** @type {string} */ n, /** @type {unknown} */ args) {
          let answer;
          try {
            answer = await ask(ref.key, { op: 'call', tool: `mcp__${plain(name)}__${plain(n)}`, arguments: args });
          } catch (error) {
            // the CLI answers a tool's own error as a failed request, so it is never read as a success
            const message = String(/** @type {any} */ (error)?.message ?? error);
            if (message.startsWith('MCP server not connected')) throw new Gone();
            return textError(message);
          }
          if (!answer) throw new Gone();
          return resultOf(answer);
        },
        async rules(/** @type {string} */ n) {
          const state = (await ask(ref.key, { op: 'rules' }))?.state;
          if (!state) throw new Gone();
          const says = (/** @type {string} */ behavior) =>
            state.rules.some(
              (/** @type {any} */ r) => r.behavior === behavior && !r.notInEffect && ruleNames(r.rule, plain(name), plain(n)),
            );
          return { deny: says('deny'), ask: says('ask'), allow: says('allow') };
        },
      };
    },
  };
}

/**
 * Codex's own MCP servers, asked through the chat's thread.
 * @param {any} live @param {(chatId: string) => Promise<string | null>} [folderOf] the chat's folder, whose project config counts
 */
function codexSource(live, folderOf = async () => null) {
  /** The server's row in the thread's status, over as many pages as Codex needs. */
  const status = async (/** @type {string} */ chatId, /** @type {string} */ threadId, /** @type {string} */ name) => {
    let cursor = null;
    for (let page = 0; page < 10; page++) {
      const r = await live.codex.mcpStatus({ chatId, nativeId: threadId, cursor });
      const found = r?.data?.find((/** @type {any} */ s) => s.name === name);
      if (found) return found;
      cursor = r?.nextCursor ?? null;
      if (!cursor) break;
    }
    return null;
  };
  /** config.toml's entry for a server, as seen from the chat's folder: how it is launched, and the limits on its tools. */
  const configured = async (/** @type {string} */ chatId, /** @type {string} */ name) => {
    try {
      const cwd = await folderOf(chatId);
      const params = { includeLayers: false, ...(cwd ? { cwd } : {}) };
      return (await live.codex.request('config/read', params))?.config?.mcp_servers?.[name] ?? null;
    } catch (error) {
      noteIgnored("read Codex's MCP server settings", error);
      return null;
    }
  };
  const mark = async (/** @type {string} */ chatId, /** @type {any} */ row) =>
    fingerprint((await configured(chatId, row.name)) ?? row.serverInfo);
  const read = async (
    /** @type {string} */ threadId,
    /** @type {string} */ server,
    /** @type {string} */ uri,
    /** @type {string} */ callId,
  ) => (await live.codex.request('mcpServer/resource/read', { threadId, server, uri, originCallId: callId }))?.contents;
  return {
    /** @param {any} item @param {{ id: string }} ref */
    async found(item, ref, /** @type {unknown} */ _structured, /** @type {string} */ chatId) {
      const row = await status(chatId, ref.id, item.server);
      const tool = row?.tools?.[item.tool];
      const uri = resourceUriOf({ ui: item.mcpAppUi }) ?? resourceUriOf(tool?._meta);
      if (!row || !uri) return null;
      return {
        source: { kind: /** @type {const} */ ('codex'), server: row.name, fingerprint: await mark(chatId, row) },
        server: row.name,
        tool: toolDef(item.tool, tool),
        uri,
        arguments: item.arguments,
        result: resultOf(item.result),
        read: () => read(ref.id, row.name, uri, item.id),
      };
    },
    /** @param {string} chatId @param {import('./store.cjs').Card} card @param {{ id: string }} ref */
    async reach(chatId, card, ref) {
      const name = card.source.server;
      let row = /** @type {any} */ (null);
      try {
        row = await status(chatId, ref.id, name);
      } catch (error) {
        // Codex isn't running, or no longer holds this thread: its server can't be reached from here
        noteIgnored("look for a Codex card's server", error);
      }
      if (!row || (await mark(chatId, row)) !== card.source.fingerprint) return null;
      return {
        serverResources: true,
        tool: (/** @type {string} */ n) => {
          const t = Object.hasOwn(row.tools ?? {}, n) ? row.tools[n] : null;
          return t && { readOnly: t.annotations?.readOnlyHint === true, app: visibilityOf(t._meta).includes('app') };
        },
        read: (/** @type {string} */ uri) => read(ref.id, name, uri, card.callId),
        async call(/** @type {string} */ n, /** @type {unknown} */ args) {
          try {
            return resultOf(await live.codex.request('mcpServer/tool/call', { threadId: ref.id, server: name, tool: n, arguments: args }));
          } catch (error) {
            return textError(String(/** @type {any} */ (error)?.message ?? error));
          }
        },
        // Codex's limits come from config.toml's entry for the server; anything else asks unless the chat has Full access
        async rules(/** @type {string} */ n) {
          const c = await configured(chatId, name);
          const mode = c?.tools?.[n]?.approval_mode ?? c?.default_tools_approval_mode;
          const deny = c?.disabled_tools?.includes(n) === true || (Array.isArray(c?.enabled_tools) && !c.enabled_tools.includes(n));
          return { deny, ask: mode === 'prompt', allow: mode === 'approve' };
        },
      };
    },
  };
}

module.exports = { gatewaySource, claudeSource, codexSource, ruleNames, fingerprint, Gone };
