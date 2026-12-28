// A reply's table: a header row and body rows with a hairline between them and nothing around them, its columns fitted to the page or, when they cannot be, in a sideways scroll.
import { useRef } from 'react';
import { StyleSheet, Text, useWindowDimensions, View, type TextStyle, type ViewInstance } from 'react-native';
import { nativeGate } from '../presentation/nativeGate';
import { blockText } from '../presentation/replyText';
import { COLUMN_GAP, columnWidths } from '../presentation/tableColumns';
import { useTheme } from '../theme';
import { typo, typoWeight } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { PAGE_MARGIN } from '../ui/ds/tokens';
import type { BlockOptions } from './Markdown';
import { inline, type MarkdownNode } from './MarkdownInline';
import { SelectableCell } from './SelectableCell';
import { SideScroll } from './SideScroll';

/** Above and below a cell's words, in points. */
const CELL_PADDING = 10;

/** The words a node holds, for sizing the columns. */
const plain = (node: MarkdownNode): string => node.value ?? (node.children ?? []).map(plain).join('');

/** VoiceOver reads cell by cell, the header cells as headers, so no grid-wide label hides them or a link in one. */
export function TableBlock({ node, body, opts }: { node: MarkdownNode; body: TextStyle; opts: BlockOptions }) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const block = useRef<ViewInstance>(null);
  const rows = node.children!;
  const size = typo.subhead.fontSize!;
  const widths = columnWidths(
    rows.map((row) => row.children!.map(plain)),
    width - 2 * PAGE_MARGIN,
    size * fontScale,
  );
  const around = { theme, fx: null, size, tone: theme.ink };
  const grid = (
    <View accessibilityRole="grid">
      {rows.map((row, r) => (
        <View
          key={row.position.start.offset}
          style={{
            flexDirection: 'row',
            borderColor: theme.line,
            borderBottomWidth: r === rows.length - 1 ? 0 : StyleSheet.hairlineWidth,
          }}
        >
          {row.children!.map((cell, c) => {
            const box = {
              width: widths[c],
              // a table narrower than the page grows to its width, every column by its share
              flexGrow: widths[c],
              paddingVertical: CELL_PADDING,
              paddingRight: c === widths.length - 1 ? 0 : COLUMN_GAP,
            };
            const words = (
              <Text
                key={cell.position.start.offset}
                selectable={opts.selectable}
                accessibilityRole={r === 0 ? 'header' : undefined}
                style={[
                  body,
                  {
                    ...typo.subhead,
                    color: theme.ink,
                    textAlign: node.align?.[c] ?? 'left',
                    fontWeight: r === 0 ? typoWeight.semibold : typoWeight.regular,
                    // beside native cells the box is the wrapper's; a cell drawn by React is its own box
                    ...(opts.cells ? null : box),
                  },
                ]}
              >
                {/* the header's words are bold as a `**` run is, which the phone draws on every device; the cell's own weight alone read as regular */}
                {r === 0 ? (
                  <Text style={{ fontWeight: typoWeight.semibold }}>{inline(cell.children, { ...around, bold: true })}</Text>
                ) : (
                  inline(cell.children, around)
                )}
              </Text>
            );
            return opts.cells ? (
              <View key={cell.position.start.offset} style={box}>
                <SelectableCell
                  cell={cell}
                  header={r === 0}
                  align={node.align?.[c]}
                  selectTable={() => opts.onBlock?.('table', blockText(node), block.current)}
                  fallback={words}
                />
              </View>
            ) : (
              words
            );
          })}
        </View>
      ))}
    </View>
  );
  return (
    <SideScroll
      ref={block}
      color={theme.bg}
      contentContainerStyle={{ minWidth: '100%' }}
      onTouchStartCapture={opts.cells ? () => nativeGate.touch(false) : undefined}
    >
      {/* The press wrapper stays over native cells: a shown native cell's own menu replaces the table-wide long press (a second menu would open over a
          selection), a cell that is not native yet gets the table's menu so a press is never left with nothing, and without the wrapper the sideways
          scroller never takes a drag that starts over a native cell, and a wide table cannot be scrolled. */}
      <Tap
        feel="none"
        accessible={false}
        onLongPress={() =>
          opts.cells && nativeGate.touchedNative()
            ? nativeGate.awaitMenu(() => opts.onBlock?.('table', blockText(node), block.current))
            : opts.onBlock?.('table', blockText(node), block.current)
        }
        delayLongPress={350}
        style={{ flexGrow: 1 }}
      >
        {grid}
      </Tap>
    </SideScroll>
  );
}
