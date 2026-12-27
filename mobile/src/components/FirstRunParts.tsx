// The parts every first-run page shares (new chat, its waiting page, sign-in, pairing): the Back disc, a centred hero with one headline, and the full-width 48 pt buttons.
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { GlassButton } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { radii, size } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Icon } from './Icon';

/** The round fill behind the glyph of a page's hero. */
const HERO = 56;

/** The 44 glass disc at the page's top left: ‹ to go back, × to close a page that was opened over another. */
export function PageBack({ onPress, close = false }: { onPress: () => void; close?: boolean }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <GlassButton label={close ? t('firstRun.newChat.close') : t('firstRun.pair.back')} onPress={onPress}>
      {close ? (
        <Icon name="xmark" glyph="×" size={18} color={theme.ink} />
      ) : (
        <Icon name="chevron.left" glyph="‹" size={20} color={theme.ink} />
      )}
    </GlassButton>
  );
}

/** A 56 fill circle with one 28 glyph, a 22 / 28 headline and an optional 17 / 24 grey line: what a first-run page says. */
export function Hero({ glyph, title, line, children }: { glyph: ReactNode; title: string; line?: string | null; children?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 16 }}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{
          width: HERO,
          height: HERO,
          borderRadius: radii.pill,
          backgroundColor: theme.fill,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {glyph}
      </View>
      <Text accessibilityRole="header" style={{ ...typo.title2Semibold, color: theme.ink, textAlign: 'center' }}>
        {title}
      </Text>
      {!!line && (
        <Text accessibilityLiveRegion="polite" style={{ ...typo.body, color: theme.ink2, textAlign: 'center' }}>
          {line}
        </Text>
      )}
      {children}
    </View>
  );
}

/** A 28 pt glyph for a hero. */
export const HeroGlyph = ({ name, glyph }: { name: Parameters<typeof Icon>[0]['name']; glyph: string }) => (
  <Icon name={name} glyph={glyph} size={28} color={useTheme().ink} />
);

/** A full-width 48 pt capsule: ink when it is the one thing to do, a quiet fill otherwise. */
export function PageButton({
  title,
  onPress,
  quiet = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  quiet?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: size.pageButton,
        borderRadius: size.pageButton / 2,
        paddingHorizontal: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: quiet ? theme.fill : theme.btn,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ ...typo.calloutSemibold, color: quiet ? theme.ink : theme.btnInk, textAlign: 'center' }}>{title}</Text>
    </Tap>
  );
}
