// The built-in semantic handlers each harness runs (src/harness/adapters/semantics.ts): registered by the composition
// root, loaded on first use, since they drive the store.
import { registerSemanticLoader } from '../../../harness/adapters/semantics';

/** Register Codex's and Claude Code's built-in handlers with the semantics registry. */
export function registerSemanticHandlers() {
  registerSemanticLoader('codex', () => import('./codexSemantics').then((m) => m.CODEX_HANDLERS));
  registerSemanticLoader('claude', () => import('./claudeSemantics').then((m) => m.CLAUDE_HANDLERS));
  // opencode and Antigravity cannot rewind: editing a message restarts their session from the turns before it
  for (const kind of ['acp:opencode', 'acp:antigravity'] as const)
    registerSemanticLoader(kind, () => import('./restartSemantics').then((m) => m.RESTART_HANDLERS));
  // Claude Code and Codex on a machine are drawn as ACP chats, whose agent there runs the semantic
  for (const kind of ['acp:host-claude', 'acp:host-codex'] as const)
    registerSemanticLoader(kind, () => import('./hostSemantics').then((m) => m.HOST_HANDLERS));
  // Local ACP harnesses without a specific override (such as opencode) share MoPilot-managed goal actions
  registerSemanticLoader('acp', () => import('./acpSemantics').then((m) => m.ACP_HANDLERS));
}
