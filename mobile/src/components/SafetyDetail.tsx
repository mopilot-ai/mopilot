// The safety number of a pairing as a detail under the wait for the computer's Connect: a quiet "Check the number" row opens the digits and what to do when the computer's differ (#5320); it is not removed, only no longer the first thing on the screen.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { groupSafety, speakSafety } from '../../../shared/remote/safetyNumber.mjs';
import { Tap } from '../ui/ds/Tap';
import { radii, size } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Icon } from './Icon';

export function SafetyDetail({ number }: { number: string }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ borderRadius: radii.group, backgroundColor: theme.group, overflow: 'hidden' }}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={t('firstRun.pair.check')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        feel="row"
        rowColor={theme.fill}
        style={{
          minHeight: size.sheetRow,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 20,
        }}
      >
        <Text style={{ ...typo.bodySemibold, color: theme.accent }}>{t('firstRun.pair.check')}</Text>
        <Icon name={open ? 'chevron.up' : 'chevron.down'} glyph={open ? '▴' : '▾'} size={14} color={theme.accent} />
      </Tap>
      {open && (
        <View style={{ gap: 6, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, borderTopWidth: 0.5, borderTopColor: theme.line }}>
          <Text
            accessibilityLabel={t('firstRun.pair.speak', { spoken: speakSafety(number) })}
            style={{ fontFamily: monoFamily(), ...typo.monoLargeSemibold, color: theme.ink }}
          >
            {groupSafety(number)}
          </Text>
          <Text style={{ ...typo.subhead, color: theme.ink2 }}>{t('firstRun.pair.same')}</Text>
        </View>
      )}
    </View>
  );
}
