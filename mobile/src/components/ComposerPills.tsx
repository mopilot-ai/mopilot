// The two pills of the composer's card, sharing its bar: the model and, when it is not the usual one, what the agent may do without asking. Which words are drawn follows from the room (composerPills).
import { useWindowDimensions } from 'react-native';
import { type PillWords, pillRoom, planPills } from '../presentation/composerPills';
import { ModelPill, PermissionPill } from './ComposerParts';

export function ComposerPills({
  words,
  permission,
  openModel,
  openPermission,
}: {
  words: PillWords;
  /** Null for the usual one. */
  permission: { id: string; label: string } | null;
  openModel: () => void;
  openPermission: () => void;
}) {
  const window = useWindowDimensions();
  const plan = planPills(words, permission, pillRoom(window.width), window.fontScale);
  return (
    <>
      <ModelPill model={words.model} detail={plan.detail ? words.detail : undefined} said={words.detail} onPress={openModel} />
      {permission && <PermissionPill {...permission} words={plan.permission === 'words'} onPress={openPermission} />}
    </>
  );
}
