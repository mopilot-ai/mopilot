// Claude for iOS's sheet layout: a 44 glass ✕ (or ‹) disc at the card's top left, the title centred on the disc's axis, then the sheet's content on the sheet colour.
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { useLargeText } from '../useLargeText';
import { GlassButton } from '../ui/ds/Glass';
import { BackGlyph, CloseGlyph } from './Icon';
import { CLOSE, GROUP } from './sheetGeometry';
import { typo } from '../typography';

/** Space the title keeps clear on each side: the disc and its gap, or a text control's width when there is one. */
const TITLE_CLEAR = CLOSE.size + 12;
const TITLE_CLEAR_RIGHT = 96;
/** Under the header row, before the content. */
const HEADER_GAP = 12;

/**
 * The header row of a sheet: ✕ (or ‹ when `back`) at 20 / 20, the title centred on the disc's axis whatever stands at the right, and an optional text control at the right.
 * It sits in the same place on every page of a sheet, so going from one page to another moves nothing but the words.
 */
export function SheetHeader({
  title,
  onClose,
  back = false,
  right,
}: {
  title: string;
  onClose: () => void;
  /** a sheet page reached from another one: ‹ instead of ✕ */
  back?: boolean;
  right?: ReactNode;
}) {
  const theme = useTheme();
  const large = useLargeText();
  return (
    <View
      style={{
        minHeight: CLOSE.size,
        marginTop: CLOSE.inset,
        marginHorizontal: CLOSE.inset,
        marginBottom: HEADER_GAP,
        justifyContent: 'center',
      }}
    >
      {/* under the buttons in the stacking order, so a tap on the disc or the control never reaches the title */}
      <View pointerEvents="none" style={{ paddingHorizontal: right ? TITLE_CLEAR_RIGHT : TITLE_CLEAR, justifyContent: 'center' }}>
        <Text
          accessibilityRole="header"
          numberOfLines={large ? 3 : 1}
          style={{ textAlign: 'center', ...typo.bodySemibold, color: theme.ink }}
        >
          {title}
        </Text>
      </View>
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <GlassButton label={back ? 'Back' : 'Close'} onPress={onClose}>
          {back ? <BackGlyph color={theme.ink} /> : <CloseGlyph color={theme.ink} />}
        </GlassButton>
        {right}
      </View>
    </View>
  );
}

/** A whole sheet: the header and its content, scrolling, on the sheet colour with the groups' 20 pt side inset. */
export function SheetFrame({
  title,
  onClose,
  back,
  right,
  children,
}: {
  title: string;
  onClose: () => void;
  back?: boolean;
  right?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.sheet }}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 26 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <SheetHeader title={title} onClose={onClose} back={back} right={right} />
        <View style={{ paddingHorizontal: GROUP.inset }}>{children}</View>
      </ScrollView>
    </View>
  );
}
