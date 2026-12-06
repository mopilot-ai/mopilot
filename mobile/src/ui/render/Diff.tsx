// Draws a unified diff from its text and props alone: a header per file, a scrolling block per hunk, added and removed lines tinted and spoken, shown a window of lines at a time.
import { memo, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { say, type RenderStrings, type RenderTheme } from './contract';
import { parseDiff, windowFiles, type DiffFile, type DiffLine } from './diffParse';
import { Tap } from '../ds/Tap';
import { Sideways } from './Sideways';

/** Lines (hunk headers count as lines) mounted at first, and added by each Show more: a long diff never mounts all of its rows. */
export const DIFF_WINDOW = 200;

type Props = { diff: string; theme: RenderTheme; strings: RenderStrings; collapsed?: boolean };

/** The name a file header shows: the new path, the old one for a deletion, both for a rename. */
const titleOf = (file: DiffFile): string =>
  file.oldPath && file.newPath && file.oldPath !== file.newPath
    ? `${file.oldPath} → ${file.newPath}`
    : (file.newPath ?? file.oldPath ?? '');

const SIGN = { add: '+', del: '−', ctx: ' ', note: '' } as const;

/** One line of a hunk; it only redraws when its own line changes, so Show more adds rows without redrawing the ones above. */
const Line = memo(function Line({
  line,
  theme,
  gutter,
  template,
}: {
  line: DiffLine;
  theme: RenderTheme;
  gutter: number;
  template: string;
}) {
  const mono = { fontFamily: theme.fonts.mono, fontSize: theme.sizes.code, color: theme.codeInk };
  if (line.kind === 'note')
    return (
      <View accessible accessibilityLabel={line.text} style={{ paddingHorizontal: 8 }}>
        <Text style={{ ...mono, color: theme.inkFaint }}>{line.text}</Text>
      </View>
    );
  return (
    <View
      accessible
      accessibilityLabel={say(template, { n: line.no, text: line.text })}
      style={{ flexDirection: 'row', backgroundColor: line.kind === 'add' ? theme.addBg : line.kind === 'del' ? theme.delBg : undefined }}
    >
      <Text style={{ ...mono, width: gutter, textAlign: 'right', paddingRight: 6, color: theme.inkMuted }}>{line.no}</Text>
      {/* the sign says added or removed as well as the tint */}
      <Text style={{ ...mono, width: 14 }}>{SIGN[line.kind]}</Text>
      <Text selectable style={{ ...mono, paddingRight: 10 }}>
        {line.text}
      </Text>
    </View>
  );
});

export function Diff({ diff, theme, strings, collapsed = false }: Props) {
  const parsed = useMemo(() => parseDiff(diff), [diff]);
  const [limit, setLimit] = useState(DIFF_WINDOW);
  const mono = { fontFamily: theme.fonts.mono, fontSize: theme.sizes.code, color: theme.codeInk };
  const frame = { borderRadius: 8, overflow: 'hidden', backgroundColor: theme.codeBg, borderWidth: 1, borderColor: theme.line } as const;

  if (!parsed)
    // text that is not a diff stays readable as it came
    return (
      <View style={frame}>
        <Sideways>
          <Text selectable style={{ ...mono, padding: 10 }}>
            {diff}
          </Text>
        </Sideways>
      </View>
    );

  const view = collapsed ? { files: parsed.map((f) => ({ ...f, hunks: [] })), hidden: 0 } : windowFiles(parsed, limit);
  // the gutter is as wide as the largest line number needs
  const biggest = parsed.reduce((m, f) => f.hunks.reduce((mm, h) => h.lines.reduce((mmm, l) => Math.max(mmm, l.no), mm), m), 0);
  const gutter = String(biggest).length * theme.sizes.code * 0.62 + 8;

  return (
    <View style={frame}>
      {view.files.map((file) => (
        <View key={file.id}>
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel={[titleOf(file), say(strings.diffAdded, { n: file.added }), say(strings.diffRemoved, { n: file.removed })]
              .filter(Boolean)
              .join('. ')}
            style={{ backgroundColor: theme.sunken, paddingHorizontal: 10, paddingVertical: 6, flexDirection: 'row', gap: 8 }}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{ ...mono, flex: 1, fontWeight: theme.weights.semibold, color: theme.ink }}
            >
              {titleOf(file)}
            </Text>
            <Text style={{ ...mono, color: theme.inkMuted }}>{`+${file.added} −${file.removed}`}</Text>
          </View>
          {file.binary && !collapsed && <Text style={{ ...mono, padding: 10, color: theme.inkMuted }}>{strings.diffBinary}</Text>}
          {file.hunks.map((hunk) => (
            <Sideways key={hunk.id}>
              <View>
                <View
                  accessible
                  accessibilityLabel={say(strings.diffHunk, { from: hunk.from, to: hunk.to })}
                  style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: theme.sunken }}
                >
                  <Text style={{ ...mono, color: theme.inkFaint }}>{hunk.header}</Text>
                </View>
                {hunk.lines.map((l) => (
                  <Line
                    key={l.id}
                    line={l}
                    theme={theme}
                    gutter={gutter}
                    template={l.kind === 'add' ? strings.diffLineAdded : l.kind === 'del' ? strings.diffLineRemoved : strings.diffLine}
                  />
                ))}
              </View>
            </Sideways>
          ))}
        </View>
      ))}
      {view.hidden > 0 && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={say(strings.diffMore, { n: Math.min(DIFF_WINDOW, view.hidden) })}
          onPress={() => setLimit((n) => n + DIFF_WINDOW)}
          style={{ padding: 10, backgroundColor: theme.sunken }}
        >
          <Text style={{ ...mono, color: theme.link }}>{say(strings.diffMore, { n: Math.min(DIFF_WINDOW, view.hidden) })}</Text>
        </Tap>
      )}
    </View>
  );
}
