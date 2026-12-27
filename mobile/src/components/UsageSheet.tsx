// What a tap on the usage ring shows (#6224): the same account and plan windows, with the used and remaining shares.
import { Text, View } from 'react-native';
import type { UsageGlance } from '../remote/usageGlance';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useTranslation } from '../ui/i18n';
import { text } from '../ui/settings/settingsAdapters';
import { sheetWindow, type SheetWindow } from '../ui/settings/usageSheet';
import { Group, GroupItem, GroupLabel } from './Grouped';

function Window({ w }: { w: SheetWindow }) {
  const theme = useTheme();
  const color = w.level === 'full' ? theme.bad : w.level === 'warn' ? theme.warn : theme.ink2;
  return (
    <View
      accessible
      accessibilityLabel={[w.label, w.value, w.left].filter(Boolean).join(', ')}
      style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}
    >
      <Text style={{ ...typo.body, color: theme.ink }}>{w.label}</Text>
      {w.used !== null && (
        <View style={{ minHeight: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: theme.fill2 }}>
          <View style={{ minHeight: 6, width: `${w.used}%`, borderRadius: 3, backgroundColor: color }} />
        </View>
      )}
      <Text style={{ ...typo.subhead, color: w.level === 'full' ? theme.bad : theme.ink }}>{w.value}</Text>
      {!!w.left && <Text style={{ ...typo.caption, color: theme.ink2 }}>{w.left}</Text>}
    </View>
  );
}

export function UsageSheetBody({
  glance,
  now,
  macName,
  details,
}: {
  glance: UsageGlance;
  now: number;
  macName: string;
  details: () => void;
}) {
  const theme = useTheme();
  useTranslation();
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ ...typo.bodySemibold, color: theme.ink, paddingTop: 8 }}>
        {glance.computer ?? macName}
      </Text>
      <GroupLabel>{[glance.label, glance.account === glance.label ? null : glance.account].filter(Boolean).join(' · ')}</GroupLabel>
      <Group>
        {glance.windows.map((w) => (
          <Window key={w.label} w={sheetWindow(w, now)} />
        ))}
      </Group>
      {!glance.computer && (
        <Group>
          <GroupItem title={text('ring.details')} end="chevron" onPress={details} />
        </Group>
      )}
    </View>
  );
}
