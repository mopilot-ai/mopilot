// A reply's table: columns sized from their words, a header row, cells aligned as the delimiter says, and the screen's menu and native cells where it offers them.
import type { Table, TableCell } from 'mdast';
import { Fragment } from 'react';
import { Text, type TextStyle, View } from 'react-native';
import { plainText } from '../../../vendor/orca/render/markdown/plain-text';
import { mobileMarkdownTableColumnWidths } from '../../../vendor/orca/render/markdown/table-columns';
import { Inline, placed, type Ctx } from './Inline';
import { Sideways } from './Sideways';

function TableCellView({ cell, ctx, style, header }: { cell: TableCell; ctx: Ctx; style: TextStyle; header: boolean }) {
  return (
    <Text selectable={ctx.selectable} accessibilityRole={header ? 'header' : undefined} style={style}>
      <Inline nodes={cell.children} ctx={ctx} color={style.color as string} />
    </Text>
  );
}

/** A table as a header row and body rows in a sideways scroll, so a wide one keeps its columns; where the screen selects in place, each cell is its native text view. */
export function TableView({ node, ctx, text }: { node: Table; ctx: Ctx; text: TextStyle }) {
  const { theme, native } = ctx;
  const rows = node.children.map((row) => row.children);
  const widths = mobileMarkdownTableColumnWidths(
    rows.map((cells) => cells.map(plainText)),
    1,
  );
  const open = () => ctx.onBlock?.('table', node);
  const grid = (
    <View accessibilityRole="grid" style={{ borderWidth: 1, borderColor: theme.line, borderRadius: 8, overflow: 'hidden' }}>
      {placed(rows).map(({ item: cells, key }, rowAt) => (
        <View key={key} style={{ flexDirection: 'row', backgroundColor: rowAt === 0 ? theme.sunken : undefined }}>
          {placed(widths).map(({ item: width, key: cellKey }, at) => {
            const box = { width, padding: 8, borderRightWidth: 1, borderTopWidth: rowAt === 0 ? 0 : 1, borderColor: theme.line };
            const align = node.align?.[at];
            const words: TextStyle = {
              ...text,
              fontSize: theme.sizes.small,
              lineHeight: undefined,
              fontWeight: rowAt === 0 ? theme.weights.semibold : theme.weights.regular,
              textAlign: align ?? 'left',
            };
            const cell = cells[at]!;
            // a native cell sits in the box the table draws; a cell React draws is its own box
            const drawn = <TableCellView cell={cell} ctx={ctx} header={rowAt === 0} style={native ? words : { ...words, ...box }} />;
            return native ? (
              <View key={cellKey} style={box}>
                {native.cell(cell, rowAt === 0, align, open, drawn)}
              </View>
            ) : (
              <Fragment key={cellKey}>{drawn}</Fragment>
            );
          })}
        </View>
      ))}
    </View>
  );
  return (
    // the press stays over native cells: a cell that is not native yet gets the table's menu
    <Sideways onTouchStartCapture={native?.scrollStart} onLongPress={ctx.onBlock && (() => (native ? native.pressTable(open) : open()))}>
      {grid}
    </Sideways>
  );
}
