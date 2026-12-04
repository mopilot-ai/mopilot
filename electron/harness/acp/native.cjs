// A harness's own server in place of its ACP process (its quirks' `native`), when the host's flag allows it and the
// installed version has one. A server that doesn't start leaves the chat on ACP, which says what is missing there.
const { watchProviderErrors } = require('./providerErrors.cjs');
const { toolVersion } = require('../../platform/toolVersion.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * @param {any} host the AcpHost @param {string} harness @param {any} q its quirks
 * @param {{ bin: string, env: Record<string, string | undefined>, secrets?: string[] }} ctx
 * @returns {Promise<{ agent?: any, degraded?: string } | null>} null: this harness runs over ACP as usual
 */
async function startNative(host, harness, q, { bin, env, secrets }, version = toolVersion) {
  const native = q.native;
  if (!native || !host.nativeOn(harness)) return null;
  const major = Number(/^(\d+)\./.exec((await version(bin, { env })) ?? '')?.[1]);
  if (!(major >= native.minMajor)) return null;
  /** @type {any} */
  let agent = null;
  try {
    agent = native.create({
      harness,
      command: bin,
      env,
      cwd: host.cwd,
      spawnFn: host.nativeSpawnFn,
      secrets,
      forms: true,
      onRequest: (/** @type {string} */ method, /** @type {any} */ params, /** @type {any} */ context) =>
        host.onAgentRequest(agent, method, params, context),
      onNotification: (/** @type {string} */ method, /** @type {any} */ params) => host.onAgentNotification(agent, method, params),
    });
    agent.start();
    agent.on('exit', (/** @type {any} */ info) => host.onAgentExit(agent, info));
    watchProviderErrors(host, agent, undefined);
    await agent.initialize();
    return { agent };
  } catch (error) {
    // it never ran a chat: its end is not one a chat hears of
    agent?.removeAllListeners('exit');
    agent?.kill();
    noteIgnored(`start ${q.label}'s own server`, error);
    return { degraded: native.degraded(String(/** @type {Error} */ (error)?.message ?? error)) };
  }
}

/**
 * What the host keeps for how its processes start: whether a harness's own server may run its chats (the app's flag
 * `harness.<id>.native`), what replaces that server's spawn (tests), what their environment becomes (acp/network.cjs,
 * acp/envAuth.cjs), the saved key's sign-in method and values, and whether they are told this client can sign in in a
 * terminal.
 * @param {{ flags?: (key: string) => unknown, nativeSpawnFn?: Function, network?: Function,
 *   lentAuthFn?: (harness: string) => string | null, terminalAuth?: () => boolean,
 *   secretsFn?: (harness: string) => string[] }} o the host's options
 */
const nativeOptions = (o) => ({
  nativeOn: (/** @type {string} */ harness) => o.flags?.(`harness.${harness}.native`) === true,
  nativeSpawnFn: o.nativeSpawnFn,
  network: o.network,
  lentAuthFn: o.lentAuthFn,
  secretsFn: o.secretsFn,
  terminalAuth: o.terminalAuth,
});

/** The note a chat opens with, saying once when it is on ACP because its harness's own server didn't start. */
const withDegraded = (/** @type {string | null} */ note, /** @type {{ degraded?: string }} */ agent) =>
  agent.degraded ? [note, agent.degraded].filter(Boolean).join(' · ') : note;

module.exports = { startNative, nativeOptions, withDegraded };
