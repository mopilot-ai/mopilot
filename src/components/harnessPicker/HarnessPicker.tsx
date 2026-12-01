// Model-picker routing and the public harness icon, usage and switch-indicator entrypoint.
import { FirstTierPicker } from './FirstTierPicker';
import { useComposerHarness } from '../../session/useComposerHarness';
import { useStore } from '../../store/core';
import { useEnabledHarnesses } from '../../lib/flags';
import { newChatHostPick } from '../../store/projects';
import { HostModelPicker } from '../composer/HostModelPicker';
import { useHostChats, machineOfChat } from '../../lib/hostChats';
export { HarnessIcon, BasicHarnessIcon, UsageMeters, signInHarness, ThreadHarnessBadge } from './badges';
export { SwitchChip } from './SwitchChip';

export function ModelPicker({ threadId }: { threadId: string | null }) {
  const { basic, harness } = useComposerHarness(threadId);
  const enabled = useEnabledHarnesses();
  // a new chat in a folder on another machine picks among that machine's agents, not this Mac's
  const draftHost = useStore((s) => (!threadId ? newChatHostPick(s)?.id : null));
  const owner = machineOfChat(useHostChats(), threadId);
  if (owner === null)
    return (
      <button className="model-btn" disabled>
        Reading machine…
      </button>
    );
  const hostId = draftHost || owner;
  if (hostId) return <HostModelPicker threadId={threadId} hostId={hostId} />;
  // the one picker for every harness; on a basic one the first-tier id only stands in for its hooks
  const h = harness ?? enabled[0] ?? 'claude';
  // the frame between a switch to a basic harness and the store catching up has neither id: nothing to draw
  return basic || harness ? <FirstTierPicker threadId={threadId} h={h} basic={basic} /> : null;
}
