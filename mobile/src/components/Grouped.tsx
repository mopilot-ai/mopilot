// Claude for iOS's sheet lists: a grey group label, 26 pt rounded groups of rows (52 high, 68 with a second line), each with a glyph, a title and its grey line, a value, a chevron or a check.
import { useLargeText } from '../useLargeText';
import type { ReactElement, ReactNode } from 'react';
import { Children, createContext, Fragment, useContext } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Hairline } from '../ui/ds/Hairline';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { SHEET_LOOK, VALUE_SHARE, valueBelow, type GroupLook } from './rowLayout';
import { typo } from '../typography';

/** Which look the groups under it take: a sheet's by default, a Settings page's inside its frame. */
export const GroupLookContext = createContext<GroupLook>(SHEET_LOOK);

/** The grey label above a group ("Computers", "App"). */
export function GroupLabel({ children }: { children: string }) {
  const theme = useTheme();
  const look = useContext(GroupLookContext);
  return (
    <Text
      accessibilityRole="header"
      style={{ ...typo.footnoteSemibold, color: theme.ink2, paddingHorizontal: look.inset, paddingTop: 6, paddingBottom: 8 }}
    >
      {children}
    </Text>
  );
}

/** The glyph column of a row and the gap after it: where its title starts. */
const ICON_COLUMN = 24;
const ROW_GAP = 14;

/**
 * Rows on one rounded group, with a hairline between them. The hairline is inset 20 on both sides, as in Claude's sheets, so it
 * stops short of the group's edge where the text starts. (The "no dividers" rule of the design tokens is for lists of sessions, which have none.)
 */
export function Group({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const look = useContext(GroupLookContext);
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={{ borderRadius: look.radius, backgroundColor: theme.group, overflow: 'hidden', marginBottom: 16 }}>
      {rows.map((row, i) => (
        <Fragment key={(row as ReactElement).key}>
          {i > 0 && <Hairline left={look.inset} right={look.inset} />}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/** One row of a group. `end` is what sits at its right edge: a chevron (opens a page), a check (the chosen one) or nothing. */
export function GroupItem({
  title,
  detail,
  value,
  badge,
  say,
  label,
  icon,
  end = 'none',
  tone = 'ink',
  onPress,
  trailing,
  muted = false,
  stack = false,
}: {
  title: string;
  /** the grey line under the title */
  detail?: string;
  /** the grey value before the end mark ("System") */
  value?: string;
  /** a small grey pill before the value ("Recommended") */
  badge?: string;
  /** a state the row shows another way (the grey line) that VoiceOver says after the name ("At its limit") */
  say?: string;
  /** what VoiceOver says for the row, when the name alone does not say what it acts on ("Hide: Reply to Sam") */
  label?: string;
  icon?: ReactNode;
  end?: 'chevron' | 'check' | 'none';
  /** 'link' is the blue of an action row (Add a computer), 'danger' the red of Sign out */
  tone?: 'ink' | 'link' | 'danger';
  onPress?: () => void;
  /** a control in place of the end mark, such as a switch */
  trailing?: ReactNode;
  /** the value goes under the name at every text size: a value too long to sit beside the name without squeezing it into a few letters a line */
  stack?: boolean;
  /** an option that cannot be chosen now (its reason is the grey line): drawn quieter and read as dimmed, still pressable to show why */
  muted?: boolean;
}) {
  const theme = useTheme();
  const look = useContext(GroupLookContext);
  const large = useLargeText();
  const ink = muted ? theme.ink2 : tone === 'link' ? theme.accent : tone === 'danger' ? theme.bad : theme.ink;
  // a value that would take the name's width (large text, or a long one) goes under the name; any other stays at the right and is cut before the name is
  const below = valueBelow(title, value, large || stack, useWindowDimensions().width);
  const body = (
    <>
      {icon && <View style={{ width: ICON_COLUMN, alignItems: 'center' }}>{icon}</View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...typo.body, color: ink, textAlign: tone === 'danger' && !icon ? 'center' : 'left' }}>{title}</Text>
        {!!detail && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{detail}</Text>}
        {below && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{value}</Text>}
      </View>
      {!!badge && (
        <View style={{ backgroundColor: theme.fill, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
          <Text style={{ ...typo.footnote, color: theme.ink2 }}>{badge}</Text>
        </View>
      )}
      {!below && !!value && (
        <Text numberOfLines={1} style={{ ...typo.body, color: theme.ink2, flexShrink: 1, maxWidth: `${VALUE_SHARE * 100}%` }}>
          {value}
        </Text>
      )}
      {trailing}
      {!trailing && end === 'chevron' && <Icon name="chevron.right" glyph="›" size={14} color={theme.ink2} />}
      {!trailing && end === 'check' && <Icon name="checkmark" glyph="✓" size={16} color={theme.accent} />}
    </>
  );
  const row = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ROW_GAP,
    minHeight: detail ? look.rowDetail : look.row,
    paddingHorizontal: look.inset,
    paddingVertical: look.pad,
  } as const;
  // a row that only says something reads as one element when it has a state to say after its name
  if (!onPress)
    return say ? (
      <View accessible accessibilityLabel={[title, badge, say, value].filter(Boolean).join(', ')} style={row}>
        {body}
      </View>
    ) : (
      <View style={row}>{body}</View>
    );
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, badge, say, value].filter(Boolean).join(', ')}
      accessibilityState={
        end === 'check' || muted ? { ...(end === 'check' ? { selected: true } : {}), ...(muted ? { disabled: true } : {}) } : undefined
      }
      onPress={onPress}
      feel="row"
      rowColor={theme.fill}
      style={row}
    >
      {body}
    </Tap>
  );
}
