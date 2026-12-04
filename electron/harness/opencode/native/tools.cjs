// A tool call of `opencode serve` as the chat reads tool calls: the shape `opencode acp` itself sends (its tool kind, title,
// locations, input and result), so both paths draw the same rows. An MCP tool, which `serve` names `<server>_<tool>`, is
// titled `mcp__<server>__<tool>`, the form MoPilot's rows and its own-tool check read.
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../../ignored.cjs');

/** A file this large is not read for a permission card's preview. */
const PREVIEW_MAX = 1_000_000;

const ALIASES = new Map([
  ['bash', 'shell'],
  ['task', 'subagent'],
  ['apply_patch', 'patch'],
]);

const canonical = (/** @type {string} */ name) => ALIASES.get(name.toLowerCase()) ?? name.toLowerCase();

const KINDS = new Map([
  ['shell', 'execute'],
  ['webfetch', 'fetch'],
  ['edit', 'edit'],
  ['patch', 'edit'],
  ['write', 'edit'],
  ['grep', 'search'],
  ['glob', 'search'],
  ['read', 'read'],
  ['subagent', 'think'],
]);

const text = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : undefined);

/** The MCP server and tool a name stands for, among the servers this chat's session was given. */
function mcpOf(/** @type {string} */ name, /** @type {string[]} */ servers) {
  const server = servers.filter((s) => name.startsWith(`${s}_`)).sort((a, b) => b.length - a.length)[0];
  return server ? { server, tool: name.slice(server.length + 1) } : null;
}

/** The files a call touches, absolute. */
function locationsOf(/** @type {string} */ name, /** @type {any} */ input, /** @type {string} */ cwd) {
  const tool = canonical(name);
  const given =
    tool === 'shell'
      ? (text(input.workdir) ?? text(input.cwd) ?? cwd)
      : ['read', 'edit', 'write'].includes(tool)
        ? (text(input.path) ?? text(input.filePath))
        : ['grep', 'glob'].includes(tool)
          ? text(input.path)
          : tool === 'external_directory'
            ? text(input.filepath)
            : undefined;
  return given ? [{ path: path.resolve(cwd, given) }] : [];
}

/**
 * What both the first sight of a call and its running state say.
 * @param {{ name: string, input: any, cwd: string, servers: string[], title?: string }} call
 */
function described({ name, input, cwd, servers, title }) {
  const mcp = mcpOf(name, servers);
  const shell = canonical(name) === 'shell';
  const label = mcp ? `mcp__${mcp.server}__${mcp.tool}` : name;
  return {
    kind: mcp ? 'other' : (KINDS.get(canonical(name)) ?? 'other'),
    title: shell ? (text(input.command) ?? title ?? name) : (title ?? label),
    locations: mcp ? [] : locationsOf(name, input, cwd),
    rawInput: shell && !input.cwd && !input.workdir ? { ...input, cwd } : input,
    ...(mcp ? { _meta: { toolName: label } } : {}),
  };
}

/** @param {{ id: string, name: string, input: any, cwd: string, servers: string[], title?: string }} call */
function pendingCall(call) {
  const d = described(call);
  return { toolCallId: call.id, name: mcpOf(call.name, call.servers) ? d.title : call.name, status: 'pending', ...d };
}

/** @param {{ id: string, name: string, input: any, cwd: string, servers: string[] }} call */
function runningCall(call) {
  return { toolCallId: call.id, status: 'in_progress', ...described(call) };
}

/** `serve`'s tool content as the chat's: text, and the images it carries inline. @returns {any[]} */
function contentOf(/** @type {any[]} */ parts) {
  return parts.flatMap((/** @type {any} */ part) => /** @type {any[]} */ (blockOf(part)));
}

function blockOf(/** @type {any} */ part) {
  if (part?.type === 'text') return [{ type: 'content', content: { type: 'text', text: part.text } }];
  const image = /^data:(image\/[^;,]+)(?:;[^,]*)*;base64,(.*)$/.exec(String(part?.uri ?? ''));
  return image ? [{ type: 'content', content: { type: 'image', mimeType: image[1], data: image[2] } }] : [];
}

/** @param {{ id: string, name: string, input: any, cwd: string, servers: string[], content: any[], metadata?: any }} call */
function completedCall(call) {
  const d = described(call);
  return {
    toolCallId: call.id,
    status: 'completed',
    locations: d.locations,
    content: contentOf(call.content),
    rawOutput: call.metadata === undefined ? {} : { metadata: call.metadata },
    ...(d._meta ? { _meta: d._meta } : {}),
  };
}

/** @param {{ id: string, name: string, input: any, cwd: string, servers: string[], content?: any[], metadata?: any, error: string }} call */
function failedCall(call) {
  return {
    toolCallId: call.id,
    status: 'failed',
    ...described(call),
    content: [...contentOf(call.content ?? []), { type: 'content', content: { type: 'text', text: call.error } }],
    rawOutput: { ...(call.metadata === undefined ? {} : { metadata: call.metadata }), error: call.error },
  };
}

/** A file's text for a preview, or null when it has none to show (missing, too large, unreadable). */
function textOf(/** @type {string} */ file) {
  try {
    return fs.statSync(file).size > PREVIEW_MAX ? null : String(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    noteIgnored('read a file for a permission preview', error, ['ENOENT']);
    return null;
  }
}

/** What an edit or a write that asks is about to do, as a diff block; [] when it can't be shown. */
function previewOf(/** @type {string} */ name, /** @type {any} */ input, /** @type {string} */ cwd) {
  const tool = canonical(name);
  const given = text(input.path) ?? text(input.filePath);
  if (!given) return [];
  const file = path.resolve(cwd, given);
  if (tool === 'write' && typeof input.content === 'string')
    return [{ type: 'diff', path: file, oldText: textOf(file), newText: input.content }];
  const before = text(input.oldString);
  const after = text(input.newString);
  if (tool === 'edit' && before !== undefined && after !== undefined)
    return [{ type: 'diff', path: file, oldText: before, newText: after }];
  return [];
}

/**
 * The tool call a permission card shows.
 * @param {{ ask: any, tool: { id: string, name: string, input: any } | null, cwd: string, servers: string[] }} o
 */
function permissionCall({ ask, tool, cwd, servers }) {
  const name = tool?.name ?? String(ask.action);
  const input = tool?.input ?? ask.metadata ?? {};
  const kind = canonical(name);
  const title =
    kind === 'webfetch'
      ? text(input.url)
      : kind === 'websearch'
        ? text(input.query)
        : ['grep', 'glob'].includes(kind)
          ? text(input.pattern)
          : ['read', 'edit', 'write'].includes(kind)
            ? (text(input.path) ?? text(input.filePath))
            : kind === 'external_directory'
              ? (text(input.description) ?? text(input.command) ?? text(input.parentDir))
              : undefined;
  const call = pendingCall({ id: tool?.id ?? ask.id, name, input, cwd, servers, ...(title ? { title } : {}) });
  const content = previewOf(name, input, cwd);
  // an ask with no file in its input still names what it is about (`external_directory`'s resources)
  const locations = call.locations.length
    ? call.locations
    : (ask.resources ?? [])
        .map((/** @type {string} */ r) => r.replace(/\/\*$/, ''))
        .filter((/** @type {string} */ r) => path.isAbsolute(r) && !/[*?]/.test(r))
        .map((/** @type {string} */ r) => ({ path: r }));
  return { ...call, locations, ...(content.length ? { content } : {}) };
}

module.exports = { mcpOf, pendingCall, runningCall, completedCall, failedCall, contentOf, permissionCall, PREVIEW_MAX };
