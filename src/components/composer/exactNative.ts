// "/usage" typed in full is the harness's own command: Enter sends it rather than picking from the menu (D-20).
import { composeCommands, resolveTyped } from '../../harness/commands';

export function isExactNative(
  nativeCmds: Parameters<typeof composeCommands>[0] | null | undefined,
  popup: { kind: string; skillsOnly?: boolean } | null,
  text: string,
) {
  if (!nativeCmds || popup?.kind !== 'slash' || popup.skillsOnly || !/^\/[\w-]+$/.test(text.trim())) return false;
  const typed = resolveTyped(text, composeCommands(nativeCmds));
  if (typed.kind === 'rpc') return typed.command.semantic === 'compact';
  return typed.kind === 'passthrough' && !!typed.command && typed.command.name !== 'goal' && typed.command.name !== 'init';
}
