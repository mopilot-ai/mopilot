// The optional iOS targets of the phone app, one file each in config/targets/ (discovered, so adding one edits no shared list). Each is off unless its environment variable is 1.
const fs = require('node:fs');
const path = require('node:path');

const discover = (dir = path.join(__dirname, 'targets')) =>
  fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.js'))
    .sort()
    .map((file) => require(path.join(dir, file)));

/**
 * The targets this build asks for. A free-account device build has none: it cannot sign the App Group they share.
 * @param {Record<string, string | undefined>} env
 * @param {{ deviceBuild: boolean, appGroup: string }} ids
 * @returns {{ plugins: unknown[], extra: { phoneTargets?: Record<string, true>, appGroup?: string } }}
 */
function phoneTargets(env, ids, targets = discover()) {
  const on = ids.deviceBuild ? [] : targets.filter((t) => (env[t.env] ?? '').trim() === '1');
  if (!on.length) return { plugins: [], extra: {} };
  return {
    plugins: on.flatMap((t) => t.plugins(ids, env)),
    extra: { phoneTargets: Object.fromEntries(on.map((t) => [t.name, true])), appGroup: ids.appGroup },
  };
}

module.exports = { phoneTargets, discover };
