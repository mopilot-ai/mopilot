// What + opens: a glass menu that grows out of the composer, over a page that is not dimmed. What a message can carry comes first, then what the chat runs with.
import { type ReactNode, useRef } from 'react';
import type { Picking } from '../remote/usePicking';
import { useTheme } from '../theme';
import { Popover, PopoverDivider, PopoverRow } from '../ui/ds/Popover';
import type { Rect } from '../ui/ds/popoverPlace';
import { t } from '../ui/i18n';
import { Icon } from './Icon';

/** A row that opens a page or a sheet of the chat: its value and the way there. */
export type AddRow = { value?: string; open: () => void };

export function AddMenu({
  anchor,
  onClose,
  picking,
  full,
  skills,
  model,
  permission,
  computer,
}: {
  /** The composer's box in window points while the menu is open: it shares the box's left and bottom edge. Null closes it. */
  anchor: Rect | null;
  onClose: () => void;
  picking: Picking;
  /** The message carries all the files it can. */
  full: boolean;
  /** Only where the composer lists skills: types the sign that opens the list. */
  skills?: () => void;
  model?: AddRow;
  /** Only where the computer lets the phone set one. */
  permission?: AddRow;
  computer?: AddRow;
}) {
  const theme = useTheme();
  // it leaves over a moment: it stays where it stood
  const place = useRef(anchor);
  if (anchor) place.current = anchor;
  if (!place.current) return null;
  const icon = (name: Parameters<typeof Icon>[0]['name'], glyph: string): ReactNode => (
    <Icon name={name} glyph={glyph} size={20} color={theme.ink} />
  );
  const none = full ? t('composer.full') : false;
  return (
    <Popover open={!!anchor} onClose={onClose} anchor={place.current} grow="up-right">
      <PopoverRow label={t('composer.camera')} icon={icon('camera', '◉')} disabled={none} onPress={picking.camera} />
      <PopoverRow label={t('composer.photos')} icon={icon('photo.on.rectangle', '▣')} disabled={none} onPress={picking.photos} />
      <PopoverRow label={t('composer.files')} icon={icon('paperclip', '▤')} disabled={none} onPress={picking.files} />
      {skills && <PopoverRow label={t('composer.skills')} icon={icon('text.document', '/')} onPress={skills} />}
      {(model || permission || computer) && <PopoverDivider />}
      {model && <PopoverRow label={t('composer.model')} value={model.value} icon={icon('cpu', '⚙')} onPress={model.open} />}
      {permission && (
        <PopoverRow label={t('composer.permission')} value={permission.value} icon={icon('hand.raised', '✋')} onPress={permission.open} />
      )}
      {computer && (
        <PopoverRow label={t('composer.computer')} value={computer.value} icon={icon('desktopcomputer', '▭')} onPress={computer.open} />
      )}
    </Popover>
  );
}
