// The chats this chat started, from its menu: grouped as Needs input, Working, Stopped and Done; a tap opens one over its parent.
import { Fragment } from 'react';
import { useTranslation } from '../ui/i18n';
import type { SubchatGroup, SubsessionRow } from '../presentation/subchats';
import { BottomSheet } from './BottomSheet';
import { Group, GroupItem, GroupLabel } from './Grouped';

/** The groups in the order they are read, by their words: what waits for the person first, what is over last. */
const WORDS: Record<SubchatGroup, string> = {
  needsInput: 'homeList.needsInput',
  working: 'homeList.working',
  stopped: 'homeList.stoppedGroup',
  done: 'homeList.done',
};

/** The rows by group; rows whose state is not known now (the list is the last one read) stand together, under no heading. */
export function grouped(rows: readonly SubsessionRow[]): { group: SubchatGroup | null; rows: SubsessionRow[] }[] {
  const groups: (SubchatGroup | null)[] = [null, ...(Object.keys(WORDS) as SubchatGroup[])];
  return groups.map((group) => ({ group, rows: rows.filter((row) => (row.group ?? null) === group) })).filter((g) => g.rows.length > 0);
}

export function SubchatsSheet({
  open,
  rows,
  onClose,
  openChat,
}: {
  open: boolean;
  rows: readonly SubsessionRow[];
  onClose: () => void;
  openChat: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet open={open} title={t('homeList.subChatsTitle')} onClose={onClose}>
      {grouped(rows).map(({ group, rows: inside }) => (
        <Fragment key={group ?? 'unknown'}>
          {group && <GroupLabel>{t(WORDS[group])}</GroupLabel>}
          <Group>
            {inside.map((row) => (
              <GroupItem
                key={row.id}
                title={row.title}
                end="chevron"
                onPress={() => {
                  onClose();
                  openChat(row.id);
                }}
              />
            ))}
          </Group>
        </Fragment>
      ))}
    </BottomSheet>
  );
}
