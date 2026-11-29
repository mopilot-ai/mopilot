// What a terminal chat's agent is called ('Aider', or the name the user gave their own command), by its segment key.
import { parseTerminalKey, terminalPreset } from '../../shared/terminalAgents.mjs';

const labels = new Map<string, string>();

/** Note a terminal's agent label as main's view of it says (src/session/harness/terminal.ts). */
export function noteTerminalLabel(key: string, label: string) {
  if (label) labels.set(key, label);
}

/** A terminal segment's agent label: the one main said, else its preset's, else the agent id; null for another key. */
export function terminalLabelOf(key: string | null | undefined): string | null {
  const parsed = parseTerminalKey(key);
  if (!parsed) return null;
  return labels.get(key!) ?? terminalPreset(parsed.agent)?.label ?? parsed.agent;
}
