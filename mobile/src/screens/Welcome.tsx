// The signed-out home: the mark, the name, what the app is, and one Sign in capsule.
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { PageButton } from '../components/FirstRunParts';
import { useTranslation } from '../ui/i18n';
import { radii } from '../ui/ds/tokens';
import { useTheme } from '../theme';
import { typo } from '../typography';

/** The app's mark: an ink tile. */
const MARK = 72;

export function Welcome({ busy, signIn }: { busy: boolean; signIn: () => unknown }) {
  // held here: the sign-in's own first step retires the screen's busy flag, and a second tap would open a second sign-in that cancels the first
  const held = useRef(false);
  const [opening, setOpening] = useState(false);
  const press = () => {
    if (held.current) return;
    held.current = true;
    setOpening(true);
    void Promise.resolve(signIn()).finally(() => {
      held.current = false;
      setOpening(false);
    });
  };
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View style={{ gap: 28, paddingTop: 48 }}>
      <View style={{ alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: MARK,
            height: MARK,
            borderRadius: radii.sheet / 2,
            backgroundColor: theme.btn,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text allowFontScaling={false} style={{ ...typo.largeTitleBold, color: theme.btnInk }}>
            M
          </Text>
        </View>
        <Text accessibilityRole="header" style={{ ...typo.title2Semibold, color: theme.ink, textAlign: 'center' }}>
          MoPilot
        </Text>
        <Text style={{ ...typo.body, color: theme.ink2, textAlign: 'center' }}>{t('firstRun.welcome.tagline')}</Text>
      </View>
      <PageButton
        title={busy || opening ? t('firstRun.welcome.opening') : t('firstRun.welcome.signIn')}
        disabled={busy || opening}
        onPress={press}
      />
    </View>
  );
}
