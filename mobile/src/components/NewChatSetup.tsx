// New chat's one chip ("Claude Code · Studio Mac · mopilot") and the setup sheet it opens: Agent, Computer, Project (or Folder on a Host) and Account, each row opening the picker the page already has.
import { Text, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { useTranslation } from '../ui/i18n';
import { size } from '../ui/ds/tokens';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { BottomSheet } from './BottomSheet';
import { Group, GroupItem } from './Grouped';
import { Icon } from './Icon';

/** Why the computer cannot answer now, in the words the chip and the sheet use; null when it can. */
export type ComputerState = 'asleep' | 'offline' | null;

/** A machine the Mac lists says "asleep" in its own line or in a cloud host's state; anything else that is not online is offline. */
export function computerState(
  machine: { status: string; line?: string; cloud?: string | null } | null,
  mac: { online: boolean },
): ComputerState {
  if (!machine) return mac.online ? null : 'offline';
  if (machine.cloud === 'asleep' || /\basleep\b/i.test(machine.line ?? '')) return 'asleep';
  return machine.status === 'online' ? null : 'offline';
}

/** The chip's words: agent, computer and where the chat works; a computer that cannot answer says so in place of the folder, and a Host with no folder yet asks for one. */
export function setupLine(a: { agent?: string; computer: string; place: string | null; state: ComputerState; needsFolder: boolean }) {
  const lead = [a.agent, a.computer].filter(Boolean).join(' · ');
  if (a.state) return { lead, tail: { key: a.state, ask: false } };
  if (a.needsFolder) return { lead, tail: { key: 'chooseFolder' as const, ask: true } };
  return { lead: [lead, a.place].filter(Boolean).join(' · '), tail: null };
}

export function SetupChip({ lead, tail, onPress }: { lead: string; tail: { text: string; ask: boolean } | null; onPress: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={[t('firstRun.newChat.setup'), lead, tail?.text].filter(Boolean).join(', ')}
      hitSlop={4}
      onPress={onPress}
      style={{
        minHeight: size.smallButton,
        maxWidth: '100%',
        borderRadius: size.smallButton / 2,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: theme.fill,
      }}
    >
      <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink, flexShrink: 1 }}>
        {lead}
      </Text>
      {!!tail && <Text style={{ ...typo.subheadSemibold, color: tail.ask ? theme.accent : theme.ink2 }}>{`· ${tail.text}`}</Text>}
      <Icon name="chevron.down" glyph="⌄" size={14} color={theme.ink2} />
    </Tap>
  );
}

export type SetupRow = { key: 'agent' | 'computer' | 'project' | 'account'; title: string; value: string; open: () => void };

/** The sheet: one grouped list of the choices a chat starts with, and the line that says closing keeps the draft. */
export function SetupSheet({ open, close, rows }: { open: boolean; close: () => void; rows: SetupRow[] }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <BottomSheet open={open} title={t('firstRun.newChat.setup')} onClose={close}>
      <Group>
        {rows.map((row) => (
          <GroupItem key={row.key} title={row.title} value={row.value} end="chevron" onPress={row.open} />
        ))}
      </Group>
      <View style={{ paddingHorizontal: 20 }}>
        <Text style={{ ...typo.footnote, color: theme.ink2 }}>{t('firstRun.newChat.draftStays')}</Text>
      </View>
    </BottomSheet>
  );
}
