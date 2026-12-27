// A grouped list as in iOS Settings: rounded groups of rows (52 high, text inset 20), each a name, an optional value in ink2 and a 14 pt chevron when it opens something.
import type { ReactElement, ReactNode } from 'react';
import { Children, Fragment } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Hairline } from '../ui/ds/Hairline';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { ROW_INSET, rowHeight, VALUE_SHARE, valueBelow } from './rowLayout';
import { useLargeText } from '../useLargeText';
import { GROUP } from './sheetGeometry';
import { typo } from '../typography';

/** Rows on one rounded surface, with a hairline between them. */
export function ListGroup({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ borderRadius: GROUP.radius, backgroundColor: theme.group, overflow: 'hidden' }}>
        {rows.map((row, i) => (
          // each row keeps its own key (Children.toArray gives every child one)
          <Fragment key={(row as ReactElement).key}>
            {i > 0 && <Hairline left={ROW_INSET} right={ROW_INSET} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** A row: its name, and its value or state at the end; with `onPress` it is a button with a chevron, or `action` drawn in the accent. */
export function ListRow({
  label,
  value,
  onPress,
  action = false,
  danger = false,
  disabled = false,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  /** a row that does something here (Pair a computer) rather than opening a page: no chevron, accent text */
  action?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const large = useLargeText();
  const ink = danger ? theme.bad : action ? theme.accent : theme.ink;
  // a value that would take the name's width goes under the name; any other stays at the right and is cut before the name is
  const below = valueBelow(label, value, large, useWindowDimensions().width);
  const body = (
    <>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...typo.body, color: ink }}>{label}</Text>
        {below && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{value}</Text>}
      </View>
      {!below && !!value && (
        <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: `${VALUE_SHARE * 100}%`, ...typo.body, color: theme.ink2 }}>
          {value}
        </Text>
      )}
      {onPress && !action && !danger && <Icon name="chevron.right" glyph="›" size={14} color={theme.ink2} />}
    </>
  );
  const row = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: rowHeight(below),
    paddingHorizontal: ROW_INSET,
    paddingVertical: 10,
  } as const;
  if (!onPress) return <View style={row}>{body}</View>;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      // a held row darkens like a native list cell
      feel="row"
      rowColor={theme.fill}
      style={[row, disabled && { opacity: 0.45 }]}
    >
      {body}
    </Tap>
  );
}
