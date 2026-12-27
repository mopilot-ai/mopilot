// The gateway's client of one MCP server (#2999 C0; MoMo's servers and the gateway's managed ones), on the maintained @modelcontextprotocol/sdk: a stdio server runs as a child process of its own, with only the env its config declares (a ${VAR} or ${VAR:-default} in a declared value is filled from this process, as coding chats fill it) plus PATH and HOME (the SDK also adds the non-secret LOGNAME, SHELL, TERM and USER), never main's other environment, provider keys or the token vault's tokens; its stderr is dropped, so nothing it prints is logged (the gateway asks for its last line to say why a server ended at once, keys hidden, shown in its row and never logged). A streamable HTTP server is reached with its configured headers, plus a managed server's credential (gateway/auth.cjs), which is never filled from the environment.
const os = require('node:os');
const { lastLineOf } = require('./failure.cjs');
const { declaredCapability } = require('../platform/mcpApps.cjs');

/** How much of a server's error output is kept to read its last line from. */
const TAIL_MAX = 4096;

/** ${VAR} and ${VAR:-default} in a declared value, filled from `env`. */
const fill = (/** @type {string} */ v, /** @type {Record<string, string | undefined>} */ env) =>
  v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name, dflt) => env[name] ?? dflt ?? '');

/**
 * The env a stdio server starts with: what its config declares, PATH and HOME.
 * @param {Record<string, string>} declared @param {Record<string, string | undefined>} [env] this process's
 */
function serverEnv(declared, env = process.env) {
  const out = Object.fromEntries(Object.entries(declared).map(([k, v]) => [k, fill(v, env)]));
  return { ...out, PATH: env.PATH ?? '', HOME: os.homedir() };
}

/**
 * The headers of a streamable HTTP request: the configured ones filled from `env`, then `auth`'s as they are (a
 * credential is never filled), each replacing a configured header of the same name in any case.
 * @param {Record<string, string>} configured @param {Record<string, string>} auth @param {Record<string, string | undefined>} env
 */
function requestHeaders(configured, auth, env) {
  const taken = new Set(Object.keys(auth).map((k) => k.toLowerCase()));
  const filled = Object.entries(configured)
    .filter(([k]) => !taken.has(k.toLowerCase()))
    .map(([k, v]) => [k, fill(v, env)]);
  return { ...Object.fromEntries(filled), ...auth };
}

/**
 * Connects to a server; the caller closes the client. `auth`: what the gateway adds for a managed server's credential
 * (gateway/auth.cjs), on HTTP only; `clientName`: how MoPilot introduces itself to the server; `keepStderr`: keep the
 * last of a stdio server's error output, so a failure to connect (thrown with `lastLine`) and a later close (the
 * client's `lastLine()`) can say what the server last said.
 * @param {import('./catalog.cjs').StdioLaunch | import('./catalog.cjs').HttpLaunch} launch
 * @param {{ clientName?: string, auth?: import('./auth.cjs').RequestAuth | null, keepStderr?: boolean }} [o]
 */
async function connectServer(launch, { clientName = 'mopilot-momo', auth = null, keepStderr = false } = {}) {
  // the SDK (with zod and ajv) loads at the first connection, not at launch: most launches connect to no server
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
  // only the gateway's servers hear that MoPilot draws their tools' pages (MoMo draws none)
  const capabilities = clientName === 'mopilot-gateway' ? declaredCapability() : {};
  const client = new Client({ name: clientName, version: '1.0.0' }, { capabilities });
  const stdio = launch.type === 'stdio';
  const transport = stdio
    ? new StdioClientTransport({
        command: launch.command,
        args: launch.args,
        env: serverEnv(launch.env),
        stderr: keepStderr ? 'pipe' : 'ignore',
      })
    : new StreamableHTTPClientTransport(new URL(auth?.url ?? launch.url), {
        requestInit: { headers: requestHeaders(launch.headers, auth?.headers ?? {}, process.env) },
        ...(auth?.fetch ? { fetch: auth.fetch } : {}),
      });
  let tail = '';
  if (stdio && keepStderr)
    /** @type {any} */ (transport).stderr?.on('data', (/** @type {Buffer} */ d) => {
      tail = (tail + d.toString('utf8')).slice(-TAIL_MAX);
    });
  const lastLine = () => lastLineOf(tail);
  try {
    await client.connect(transport);
  } catch (error) {
    // let the pipe's last chunk arrive before it is read
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (error && typeof error === 'object') /** @type {any} */ (error).lastLine = lastLine();
    throw error;
  }
  return Object.assign(client, { lastLine });
}

module.exports = { connectServer, serverEnv, requestHeaders };
