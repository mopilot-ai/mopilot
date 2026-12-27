// Windows' own programs by their full path, for what decides on their answer (netstat, reg, PowerShell): no entry of PATH can stand in for one.
const path = require('node:path');
const { getEnv } = require('./winbin.cjs');

/** A file under System32, `parts` from there on. @param {string[]} parts @param {Record<string, string | undefined>} [env] */
const system32 = (parts, env = process.env) => path.win32.join(getEnv(env, 'SystemRoot') || 'C:\\Windows', 'System32', ...parts);

module.exports = { system32 };
