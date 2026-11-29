// How each harness family starts MoMo's chat (ChatStarter), tagged before any window hears of it, and the coded error
// a window can tell apart.

/** An error with a code the window can tell apart (the IPC passes both on). */
function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * @type {Record<import('../../shared/harnessKind.mjs').HarnessFamily, (s: any, cwd: string, basic: string | null, meta: object) => Promise<string> | string>}
 */
const START = {
  // its thread starts without Codex's own tools (harness/codexIsolation.cjs)
  codex: (s, cwd, _basic, meta) => s.startCodex(cwd, null, { meta, isolated: true }),
  claude: (s, cwd, _basic, meta) => s.startClaude(cwd, null, { meta }),
  acp: (s, cwd, basic, meta) => s.startAcp(basic, cwd, null, { meta }),
  // MoMo sends its brain messages, which no agent in a terminal takes
  terminal: () => {
    throw failure('not_allowed', 'MoMo can’t run in a terminal chat.');
  },
};

module.exports = { START, failure };
