// The open chat's pills in the composer's card: the model it runs with (or the agent it is moving to) and what it may do without asking, from what the computer says, or said on the last visit.
import { View } from 'react-native';
import { harnessChip } from '../presentation/chatChips';
import { usualPermission } from '../presentation/composerPills';
import { permissionWord } from '../presentation/permissionWords';
import type { ChatControls } from '../remote/controls';
import type { PillMemory } from '../remote/lastKnown';
import { useTranslation } from '../ui/i18n';
import { pillWords } from './ChatModelSheet';
import { ComposerPills } from './ComposerPills';

const noop = () => undefined;

/**
 * The permission worth a pill: its words, and the id that gives it its look; null for the usual one and before anything is known of it.
 * One that waits for the next message looks like the one that still runs: Full access is a warning until it is over.
 */
export function permissionShown(controls: ChatControls | null, last?: PillMemory | null): { id: string; label: string } | null {
  const options = controls?.options;
  const runs = options?.permissionRuns;
  const id = options ? (options.permission ?? options.permissionNow) : last?.permissionId;
  const label = options ? permissionWord(options) : last?.permission;
  return id && label && (runs || !usualPermission(id)) ? { id: runs?.id ?? id, label } : null;
}

export function ChatPills({
  controls,
  openModel,
  openPermission,
  pendingAgent,
  last,
}: {
  controls: ChatControls | null;
  openModel: () => void;
  openPermission: () => void;
  /** The agent a tapped move goes to while the computer has not answered. */
  pendingAgent?: string;
  /** What the pills last said for this chat: drawn until the computer has named the controls; they open nothing until then. */
  last?: PillMemory | null;
}) {
  const { t } = useTranslation();
  const agent = pendingAgent && (controls?.harnesses.find((h) => h.id === pendingAgent)?.label ?? harnessChip(pendingAgent));
  const moving = !!(agent || controls?.switching || (controls?.moved && controls.saving));
  const words = agent ? { model: agent, detail: t('chat.confirmingSwitch') } : controls ? pillWords(controls) : last;
  if (!words) return null;
  return (
    <View
      // quieter while the computer has not answered a pick
      style={{ flexShrink: 1, minWidth: 0, flexDirection: 'row', gap: 8, opacity: controls?.saving && !controls.moved ? 0.6 : 1 }}
      pointerEvents="box-none"
      accessibilityLiveRegion={moving ? 'polite' : 'none'}
    >
      <ComposerPills
        words={{ model: words.model, detail: words.detail, state: moving }}
        permission={permissionShown(controls, last)}
        openModel={controls ? openModel : noop}
        openPermission={controls ? openPermission : noop}
      />
    </View>
  );
}
