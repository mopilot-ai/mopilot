// What a pending switch's chip says goes to which company: "Summary goes to Anthropic". Pure.
import type { PendingSwitch } from '../../harness/types';

/** A company the agent's own name already says is not named twice; an agent with no company is named by its label. */
export function sentLine(mode: PendingSwitch['mode'], label: string, vendor?: string | null) {
  const what = mode === 'workspace' ? 'Workspace' : mode === 'summary' ? 'Summary' : 'Conversation';
  const named = vendor ? (label.toLowerCase().includes(vendor.toLowerCase()) ? null : vendor) : label;
  if (named) return `${what} goes to ${named}`;
  return mode === 'workspace' ? 'Sends the workspace' : mode === 'summary' ? 'Sends a summary' : 'Sends the conversation';
}
