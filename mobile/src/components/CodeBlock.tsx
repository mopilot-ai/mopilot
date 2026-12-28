// A reply's code: a quiet block that scrolls sideways, with a Copy button in its corner that says when it has copied.
import { useRef } from 'react';
import { Text, useWindowDimensions, View, type ViewInstance } from 'react-native';
import { monoFamily } from '../fonts';
import { copyText } from '../platform/clipboard';
import { nativeGate } from '../presentation/nativeGate';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { radii, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { useCopied } from '../useCopied';
import { Icon } from './Icon';
import { SIDE_FADE, sideFade, SideScroll } from './SideScroll';

/** The button's side and its space from the block's corner, in points. */
const BUTTON = 32;
const INSET = 6;

function CopyButton({ code }: { code: string }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { copied, press } = useCopied(() => copyText(code));
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={copied ? t('message.copied') : t('message.copyCode')}
      onPress={press}
      hitSlop={INSET}
      style={{ width: BUTTON, height: BUTTON, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={copied ? 'checkmark' : 'doc.on.doc'} glyph={copied ? '✓' : '⧉'} size={15} color={theme.ink2} />
    </Tap>
  );
}

export function CodeBlock({
  code,
  selectable,
  onLongPress,
}: {
  code: string;
  selectable: boolean;
  onLongPress?: (held: ViewInstance | null) => void;
}) {
  const theme = useTheme();
  const block = useRef<ViewInstance>(null);
  const { fontScale } = useWindowDimensions();
  const line = typo.mono.lineHeight! * fontScale;
  // the button stands on a patch of the block's own colour that covers whole lines, so no letter shows cut in half under it
  const covered = Math.min(code.split('\n').length, Math.max(1, Math.round(BUTTON / line)));
  return (
    <View ref={block} style={{ backgroundColor: theme.fill, borderRadius: radii.control, overflow: 'hidden' }}>
      <SideScroll color={theme.fill} contentContainerStyle={{ padding: spacing.md, paddingRight: BUTTON + 2 * INSET }}>
        <Tap
          feel="none"
          accessible={false}
          onLongPress={() => nativeGate.touchedNative() || onLongPress?.(block.current)}
          delayLongPress={350}
        >
          <Text selectable={selectable} style={{ fontFamily: monoFamily(), ...typo.mono, color: theme.ink }}>
            {code}
          </Text>
        </Tap>
      </SideScroll>
      <View style={{ position: 'absolute', top: 0, right: 0, height: Math.max(spacing.md + covered * line, BUTTON + 2 * INSET) }}>
        <View pointerEvents="none" style={{ ...sideFade(theme.fill), right: BUTTON + 2 * INSET, width: SIDE_FADE }} />
        <View style={{ padding: INSET, height: '100%', backgroundColor: theme.fill }}>
          <CopyButton code={code} />
        </View>
      </View>
    </View>
  );
}
