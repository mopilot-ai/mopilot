// The network settings an ACP harness process starts with (flag `acp.proxy`): loopback kept off any proxy, as Codex gets it, and, where the environment names no proxy, the macOS system HTTP and HTTPS proxy with its bypass list.
const { proc } = require('../../platform/ports/proc.cjs');
const { loopbackDirect } = require('../../platform/loopbackHttp.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const SCUTIL = '/usr/sbin/scutil';
const TIMEOUT_MS = 2000;
const PROXY_NAMES = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];

/**
 * The top level of `scutil --proxy`: its own keys and its exception list. Dictionaries nested in it (`__SCOPED__`, one
 * per interface) repeat the same keys for that interface only, so they are not read.
 * @param {string} text
 */
function topLevel(text) {
  /** @type {Record<string, string>} */
  const values = {};
  /** @type {string[]} */
  const exceptions = [];
  /** @type {string[]} the keys of the containers a line is inside */
  const inside = [];
  for (const line of text.split('\n').map((l) => l.trim())) {
    const [key, value = ''] = line.split(/ : (.*)/);
    if (line.endsWith('{')) inside.push(value ? key : '');
    else if (line === '}') inside.pop();
    else if (inside.length === 1) values[key] = value;
    else if (inside.length === 2 && inside[1] === 'ExceptionsList' && value) exceptions.push(value);
  }
  return { values, exceptions };
}

/**
 * A system exception as NO_PROXY entries: `*.local` is a suffix, and an address range written the system's way
 * (`192.168.*`, `169.254/16`) is added as a full CIDR block, which more HTTP libraries read.
 * @param {string} entry
 */
function bypassOf(entry) {
  const range = /^(\d{1,3}(?:\.\d{1,3}){0,2})(?:\.\*|\/(\d{1,2}))$/.exec(entry);
  if (!range) return [entry.replace(/^\*/, '')];
  const parts = range[1].split('.');
  const bits = range[2] ?? String(parts.length * 8);
  return [entry, `${[...parts, '0', '0', '0'].slice(0, 4).join('.')}/${bits}`];
}

/**
 * `scutil --proxy` as the proxy addresses it turns on and the hosts that skip them. A SOCKS proxy is left out: the
 * agents' HTTP libraries do not agree on one from the environment. Its "exclude simple host names" switch has no
 * NO_PROXY spelling.
 * @param {string} text
 */
function parseSystemProxy(text) {
  const { values, exceptions } = topLevel(text);
  const address = (/** @type {string} */ kind) => {
    const host = values[`${kind}Proxy`];
    const port = values[`${kind}Port`];
    if (values[`${kind}Enable`] !== '1' || !host) return null;
    return `http://${host.includes(':') ? `[${host}]` : host}${port ? `:${port}` : ''}`;
  };
  return { http: address('HTTP'), https: address('HTTPS'), bypass: exceptions.flatMap(bypassOf) };
}

/** @param {typeof import('node:child_process').execFile} execFile @returns {Promise<string>} */
const readScutil = (execFile) =>
  new Promise((resolve, reject) => {
    execFile(SCUTIL, ['--proxy'], { timeout: TIMEOUT_MS }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });

/**
 * `env` with the system proxy, unless it already names a proxy of its own, an empty one included: what a person
 * exported always wins.
 * @param {Record<string, string | undefined>} env @param {ReturnType<typeof parseSystemProxy>} system
 */
function withSystemProxy(env, system) {
  if (PROXY_NAMES.some((name) => env[name] !== undefined)) return env;
  if (!system.http && !system.https) return env;
  const out = { ...env };
  if (system.http) out.HTTP_PROXY = out.http_proxy = system.http;
  if (system.https) out.HTTPS_PROXY = out.https_proxy = system.https;
  const own = [env.NO_PROXY, env.no_proxy].flatMap((list) => (list ? list.split(',') : []));
  const skip = [...new Set([...own, ...system.bypass])];
  if (skip.length) out.NO_PROXY = out.no_proxy = skip.join(',');
  return out;
}

/**
 * What an ACP harness's environment becomes before it starts. With `acp.proxy` off, it is the environment unchanged. The system proxy is
 * read at each start, so a change in System Settings reaches the next process; a read that fails leaves it out.
 * @param {{ flags: (key: string) => unknown, platform?: string, execFile?: typeof import('node:child_process').execFile }} o
 */
function createAcpNetwork({ flags, platform = process.platform, execFile }) {
  return async (/** @type {Record<string, string | undefined>} */ env) => {
    if (flags('acp.proxy') !== true) return env;
    if (platform !== 'darwin') return loopbackDirect(env);
    try {
      return loopbackDirect(withSystemProxy(env, parseSystemProxy(await readScutil(execFile ?? proc.execFile))));
    } catch (error) {
      noteIgnored("read the system's proxy settings", error);
      return loopbackDirect(env);
    }
  };
}

/**
 * `env` as the app's start settings for `harness` leave it (its saved sign-in values, then the network); a host given
 * none (a Host machine, a test) starts with `env` itself.
 * @param {((env: Record<string, string | undefined>, harness: string) => Promise<Record<string, string | undefined>>) | undefined} network
 * @param {Record<string, string | undefined>} env @param {string} harness
 */
const networkEnv = async (network, env, harness) => (network ? network(env, harness) : env);

module.exports = { createAcpNetwork, networkEnv, parseSystemProxy, withSystemProxy };
