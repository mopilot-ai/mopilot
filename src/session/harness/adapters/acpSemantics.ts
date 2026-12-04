// How a local ACP chat runs MoPilot-managed goal actions (pause, resume, extend, edit, clear); native /goal passthroughs stay passthrough.
import { ownTable } from '../../../../shared/ownTable.mjs';
import { chatProxy } from '../../../harness/adapters/proxy';
import type { Semantic } from '../../../harness/adapter';
import { unsupportedGoal, type SemanticHandler } from '../../../harness/adapters/semantics';
import { harnessInfo } from '../../../harness/registry';
import { acpHarnessOf } from '../../../harness/types';
import { nativeOf } from '../../../store/chats';

const fill = (template: string, args: string) =>
  template
    .replace(/\{args\}/g, () => args)
    .replace(/\s+/g, ' ')
    .trim();

export const ACP_HANDLERS: Partial<Record<Semantic, SemanticHandler>> = ownTable({
  goal: ({ chatId, args, cap }) => {
    if (cap?.via === 'passthrough' && cap.template) {
      return chatProxy.send(chatId, fill(cap.template, args), [], { human: true });
    }
    if (args === 'pause') return chatProxy.acpGoal(chatId, 'pause');
    if (args === 'resume') return chatProxy.acpGoal(chatId, 'resume');
    if (args === 'extend') return chatProxy.acpGoal(chatId, 'extend');
    if (args === 'clear' || args === 'clear human') return chatProxy.acpGoal(chatId, 'clear');
    if (args.startsWith('edit ')) return chatProxy.acpGoal(chatId, 'edit', args.slice(5));
    const harness = acpHarnessOf(nativeOf(chatId)) ?? 'This harness';
    return unsupportedGoal(harnessInfo(`acp:${harness}`)?.label ?? harness, args);
  },
});
