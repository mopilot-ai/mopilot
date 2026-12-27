// The native reply's look as plain data: the theme and the type scale in, the markdown view's style object out (no literals of its own).
import { typo, typoHeading, type TypeStyle } from '../typography';
import { radii, spacing } from '../../vendor/orca/ds/metrics';
import { BLOCK_GAP, codeSize, HEADING_GAP } from './replyLayout';

/** The palette keys the reply reads (a `Theme` has them all; named here so this file and its test stay free of react-native types). */
export type ReplyTheme = { ink: string; ink2: string; fill: string; line: string; accent: string };

/** The reply's look as the native view takes it: our theme (light or dark), the system sans from the type scale, hairlines only between table rows, a quiet code block. */
export function replyStyle(theme: ReplyTheme, device: { monoFamily: string; hairline: number }): Record<string, Record<string, unknown>> {
  const reply = typo.reply;
  const body = { color: theme.ink, fontSize: reply.fontSize, lineHeight: reply.lineHeight, marginTop: 0, marginBottom: BLOCK_GAP };
  const heading = (token: TypeStyle) => ({
    ...body,
    fontSize: token.fontSize,
    lineHeight: token.lineHeight,
    fontWeight: token.fontWeight,
    marginBottom: HEADING_GAP,
  });
  const mono = typo.mono;
  return {
    paragraph: body,
    h1: heading(typoHeading[1]),
    h2: heading(typoHeading[2]),
    h3: heading(typoHeading[3]),
    h4: heading(typoHeading[4]),
    h5: heading(typoHeading[5]),
    h6: heading(typoHeading[6]),
    strong: { color: theme.ink, fontWeight: 'bold' },
    em: { color: theme.ink },
    link: { color: theme.accent, underline: false },
    code: {
      fontFamily: device.monoFamily,
      fontSize: codeSize(reply.fontSize!),
      color: theme.ink,
      backgroundColor: 'transparent',
      borderColor: 'transparent',
    },
    codeBlock: {
      ...body,
      fontFamily: device.monoFamily,
      fontSize: mono.fontSize,
      lineHeight: mono.lineHeight,
      backgroundColor: theme.fill,
      borderColor: 'transparent',
      borderWidth: 0,
      borderRadius: radii.control,
      padding: spacing.md,
      marginTop: 2,
    },
    blockquote: { ...body, color: theme.ink2, borderColor: theme.line, borderWidth: 3, gapWidth: spacing.md },
    list: { ...body, bulletColor: theme.ink2, markerColor: theme.ink2, gapWidth: spacing.sm, marginBottom: BLOCK_GAP },
    thematicBreak: { color: theme.line, height: device.hairline, marginTop: spacing.sm, marginBottom: spacing.sm },
    table: {
      ...body,
      fontSize: typo.subhead.fontSize,
      lineHeight: typo.subhead.lineHeight,
      borderColor: theme.line,
      borderWidth: device.hairline,
      headerBackgroundColor: 'transparent',
      headerTextColor: theme.ink,
      headerFontFamily: undefined,
      rowEvenBackgroundColor: 'transparent',
      rowOddBackgroundColor: 'transparent',
      cellPaddingHorizontal: spacing.md,
      cellPaddingVertical: spacing.sm,
    },
    taskList: { checkedColor: theme.accent, checkedTextColor: theme.ink2, borderColor: theme.ink2, checkedStrikethrough: false },
  };
}
