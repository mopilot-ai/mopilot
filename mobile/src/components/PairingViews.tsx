// The pages of adding a computer: the camera with corner brackets, the pasted code ("Code pasted", never the raw text), and the camera that is off; each is one hero, the fewest words and full-width buttons.
import type { ReactNode } from 'react';
import { CameraView } from 'expo-camera';
import { ScrollView, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { Tap } from '../ui/ds/Tap';
import { withAlpha } from '../ui/ds/Glass';
import { radii, size } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { monoFamily } from '../fonts';
import { lifted } from '../remote/keyboardLift';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useKeyboardLift } from '../useKeyboardLift';
import { Hero, HeroGlyph, PageBack, PageButton } from './FirstRunParts';
import { Icon } from './Icon';
import { PageHeader } from './PageHeader';
import { useScreenInsets, useStyles } from './ui';

/** The four corner brackets over the viewfinder. */
function Brackets() {
  const theme = useTheme();
  // light on the camera in both themes
  const arm = { position: 'absolute', width: 28, aspectRatio: 1, borderColor: theme.termInk } as const;
  const corner = radii.control - 2;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ position: 'absolute', top: 60, bottom: 60, left: 80, right: 80 }}
    >
      <View style={{ ...arm, left: 0, top: 0, borderLeftWidth: 3, borderTopWidth: 3, borderTopLeftRadius: corner }} />
      <View style={{ ...arm, right: 0, top: 0, borderRightWidth: 3, borderTopWidth: 3, borderTopRightRadius: corner }} />
      <View style={{ ...arm, left: 0, bottom: 0, borderLeftWidth: 3, borderBottomWidth: 3, borderBottomLeftRadius: corner }} />
      <View style={{ ...arm, right: 0, bottom: 0, borderRightWidth: 3, borderBottomWidth: 3, borderBottomRightRadius: corner }} />
    </View>
  );
}

/** A blue text button centred under the content ("Paste code instead"). */
export function PairLink({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      hitSlop={8}
      style={{ alignSelf: 'center', minHeight: size.button, justifyContent: 'center' }}
    >
      <Text style={{ ...typo.body, color: theme.accent }}>{title}</Text>
    </Tap>
  );
}

/** A full page of adding a computer: the Back disc, the content that scrolls, and the buttons that stay at the bottom. With the keyboard up its bottom is the keyboard's top, so no button is ever behind it. */
export function PairPage({ onBack, children, footer }: { onBack: () => void; children: ReactNode; footer?: ReactNode }) {
  const styles = useStyles();
  // a native full page, outside the app frame's keyboard avoidance; the home indicator's room under it is the stack's, and the keyboard covers that
  const lift = useKeyboardLift();
  const home = useScreenInsets().paddingBottom;
  const ride = useAnimatedStyle(() => ({ paddingBottom: lifted(lift.value, home) }));
  return (
    <Animated.View style={[styles.page, ride]}>
      <PageHeader left={<PageBack onPress={onBack} />} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {!!footer && <View style={{ gap: 10, paddingHorizontal: 16, paddingBottom: 12 }}>{footer}</View>}
    </Animated.View>
  );
}

/** The viewfinder, as wide as the page: the live camera once allowed, else the one tap that asks for it; the brackets always. No margin here: Yoga takes it off a side of a fixed shape (tests/phoneFixedShape.invariant.test.ts). */
export function Viewfinder({
  scanning,
  busy,
  action,
  onScanned,
  onMountError,
}: {
  scanning: boolean;
  busy: boolean;
  action: { title: string; run: () => void };
  onScanned: (data: string) => void;
  onMountError: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View
      style={{
        aspectRatio: 1.08,
        borderRadius: radii.composer,
        overflow: 'hidden',
        backgroundColor: theme.termBg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {scanning ? (
        <CameraView
          style={{ position: 'absolute', inset: 0 }}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={onMountError}
          onBarcodeScanned={({ data }) => onScanned(data)}
        />
      ) : busy ? (
        <Text style={{ ...typo.calloutSemibold, color: theme.termInk }}>{t('firstRun.pair.connecting')}</Text>
      ) : (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={action.title}
          onPress={action.run}
          style={{
            minHeight: size.button,
            paddingHorizontal: 18,
            borderRadius: size.button / 2,
            justifyContent: 'center',
            backgroundColor: withAlpha(theme.termInk, 0.14),
          }}
        >
          <Text style={{ ...typo.calloutSemibold, color: theme.termInk }}>{action.title}</Text>
        </Tap>
      )}
      <Brackets />
    </View>
  );
}

/** What a pasted code looks like: one row that says it was pasted and lets it go; the code itself is never drawn. */
export function PastedCode({ clear }: { clear: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View
      style={{
        minHeight: size.pageButton,
        borderRadius: radii.control,
        backgroundColor: theme.fill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingLeft: 16,
      }}
    >
      <Icon name="checkmark" glyph="✓" size={16} color={theme.accent} />
      <Text accessibilityLiveRegion="polite" style={{ ...typo.body, color: theme.ink, flex: 1 }}>
        {t('firstRun.pair.pasted')}
      </Text>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={t('firstRun.pair.clear')}
        onPress={clear}
        style={{ width: size.button, height: size.button, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="xmark" glyph="×" size={14} color={theme.ink2} />
      </Tap>
    </View>
  );
}

/** The mono face of the pasted-code field. */
export const codeFieldStyle = { fontFamily: monoFamily(), ...typo.subhead, maxHeight: 160 } as const;

/** The camera is off and only Settings can turn it on: the hero, then Open Settings and the paste way. */
export function CameraOff({ onBack, settings, paste }: { onBack: () => void; settings: () => void; paste: () => void }) {
  const { t } = useTranslation();
  return (
    <PairPage
      onBack={onBack}
      footer={
        <>
          <PageButton title={t('firstRun.pair.openSettings')} onPress={settings} />
          <PageButton quiet title={t('firstRun.pair.paste')} onPress={paste} />
        </>
      }
    >
      <View style={{ flex: 1, paddingTop: 86 }}>
        <Hero glyph={<HeroGlyph name="camera" glyph="◉" />} title={t('firstRun.pair.cameraOff')} line={t('firstRun.pair.cameraOffBody')} />
      </View>
    </PairPage>
  );
}
