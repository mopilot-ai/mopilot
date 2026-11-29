// The one shared reader of a harness kind's spelling ('codex', 'claude', 'acp:<id>' or 'terminal:<agent>', possibly with
// a thread suffix): which family it is and, for the basic tier, which harness. Exempt from plugin/harness-gate.
/** @typedef {'codex' | 'claude' | 'acp' | 'terminal'} HarnessFamily Codex, Claude Code, any basic harness over ACP, or an agent's CLI in a terminal */

/**
 * @param {unknown} kind
 * @returns {{ family: HarnessFamily; basic: string | null; agent?: string } | null} null for anything that isn't a harness
 *   kind; a terminal kind names its agent (`agent`) and no basic harness
 */
export function parseKind(kind) {
  const k = String(kind ?? '');
  if (k === 'codex' || k === 'claude') return { family: k, basic: null };
  if (k.startsWith('acp:')) return { family: 'acp', basic: k.slice(4).split(':')[0] };
  if (k.startsWith('terminal:')) return { family: 'terminal', basic: null, agent: k.slice(9).split(':')[0] };
  return null;
}
