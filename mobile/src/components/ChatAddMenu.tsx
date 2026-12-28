// An open chat's + menu: the rows that work for this chat (the skills its computer lists, its model, its permission, where it runs) wired to the menu.
import { useEffect, useState } from 'react';
import { useMacLink } from '../macLink';
import type { DraftHandle } from '../presentation/drafts';
import { permissionWord } from '../presentation/permissionWords';
import type { Owned } from '../remote/client';
import { menusOffered } from '../remote/composerMenu';
import type { ChatControls } from '../remote/controls';
import type { Picking } from '../remote/usePicking';
import type { SettingsStart } from '../remote/useSettingsRoute';
import type { Rect } from '../ui/ds/popoverPlace';
import { AddMenu } from './AddMenu';
import { pillWords } from './ChatModelSheet';

export function ChatAddMenu({
  anchor,
  onClose,
  picking,
  full,
  request,
  controls,
  openModel,
  openPermission,
  where,
  drafts,
}: {
  /** The composer's box while the menu is open. */
  anchor: Rect | null;
  onClose: () => void;
  picking: Picking;
  full: boolean;
  request: Owned;
  controls: ChatControls | null;
  openModel: () => void;
  openPermission: () => void;
  /** opens a page of Settings: here the computer's; absent when there is none */
  where?: (page: SettingsStart) => void;
  /** the chat's draft: the Skills row types a $ into it */
  drafts: DraftHandle;
}) {
  const mac = useMacLink();
  // whether this computer lists skills: asked when the menu first opens, not when the chat does (the chat's first request is its follow), and the row stands from the start, so nothing moves under the finger
  const [skills, setSkills] = useState(true);
  const open = !!anchor;
  useEffect(() => {
    if (!open) return;
    let live = true;
    void menusOffered(request).then((offered) => live && setSkills(offered.commands));
    return () => {
      live = false;
    };
  }, [open, request]);
  const words = controls && pillWords(controls);
  return (
    <AddMenu
      anchor={anchor}
      onClose={onClose}
      picking={picking}
      full={full}
      skills={skills ? () => drafts.set(drafts.get().trim() ? `${drafts.get().trimEnd()} $` : '$') : undefined}
      model={words ? { value: words.model, open: openModel } : undefined}
      // only where this computer lets the phone set one
      permission={
        controls?.methods.permit && controls.options.permissions.length
          ? { value: permissionWord(controls.options) ?? undefined, open: openPermission }
          : undefined
      }
      computer={where && mac.pairId ? { value: mac.name, open: () => where(`computer:${mac.pairId}`) } : undefined}
    />
  );
}
