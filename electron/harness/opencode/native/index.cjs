// MoPilot's native adapter for opencode 2.x as its harness quirks name it (quirks/opencode.cjs): how to make one chat's
// agent, from which version, and what a chat says when it runs over ACP instead.
const { OpencodeAgent } = require('./agent.cjs');

/**
 * The environment its server starts with: the process's own, with the to-do tool turned on (opencode ships it off), so a
 * chat's plan can be shown.
 * @param {Record<string, string | undefined>} env
 */
function serveEnv(env) {
  const config = env.OPENCODE_CONFIG_CONTENT ? JSON.parse(env.OPENCODE_CONFIG_CONTENT) : {};
  return { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...config, experimental: { ...config.experimental, todo: true } }) };
}

const opencodeNative = {
  minMajor: 2,
  /** @param {ConstructorParameters<typeof OpencodeAgent>[0]} o */
  create: (o) => new OpencodeAgent({ ...o, env: serveEnv(o.env) }),
  /** @param {string} why */
  degraded: (why) => `opencode's server didn't start (${why}). Using ACP: editing an earlier message won't restore files.`,
};

module.exports = { opencodeNative, serveEnv };
