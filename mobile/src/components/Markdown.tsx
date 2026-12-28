// A reply's Markdown (CommonMark and tables) as native text: paragraphs, headings, lists, quotes and rules here, its words, code blocks and tables in files of their own.
import { memo, useMemo, useRef, type ReactNode } from 'react';
import { Text, useWindowDimensions, View, type TextStyle, type ViewInstance } from 'react-native';
import { Hairline } from '../ui/ds/Hairline';
import { Tap } from '../ui/ds/Tap';
import Animated, { Easing, FadeIn, useReducedMotion } from 'react-native-reanimated';
import { parseGrowing, parseWhole, signatureOf, type GrowingParse, type MdNode } from '../presentation/growingParse';
import { BLOCK_GAP, HEADING_GAP, ITEM_GAP, markIndent, markOf, taskOf } from '../presentation/replyLayout';
import { blockText } from '../presentation/replyText';
import { useTheme, type Theme } from '../theme';
import { dur, ease } from '../motion';
import type { Step } from '../presentation/wordFade';
import { frameClock } from '../presentation/frameClock';
import { useFading, useSteadySteps } from '../presentation/useWordFade';
import { typo, typoHeading } from '../typography';
import { groupRuns } from '../presentation/proseRuns';
import { nativeSelectableText } from '../platform/selectableText';
import { nativeGate } from '../presentation/nativeGate';
import { CodeBlock } from './CodeBlock';
import { inline, type Fx, type MarkdownNode as Node } from './MarkdownInline';
import { SelectableRun } from './SelectableRun';
import { TableBlock } from './TableBlock';

/** The body of a card or sheet, and the space between its blocks. */
const CARD: TextStyle = { ...typo.subhead };
const CARD_GAP = 8;
/** An assistant's reply: the system face at 17 pt on 24, as Claude for iOS sets it. */
const REPLY: TextStyle = { ...typo.reply };

/** A block that is not prose (a code block, a rule) arrives while the reply streams fading in on the enter curve. */
const arrive = FadeIn.duration(dur.base).easing(Easing.bezier(...ease.enter));

/**
 * What a block is drawn with besides its content: `selectable` (prose that the system selects whole; a reply turns it off, since its own
 * long-press menu selects any range) and `a11y`, the custom VoiceOver actions the first block of a reply carries.
 */
export type BlockOptions = {
  selectable: boolean;
  /** a table's cells are native text views iOS selects words in (the in-place selection is on) */
  cells?: boolean;
  /** a long press on a code block or a table: the reply's menu for that block (Copy code, Copy table), beside `held` where it is given */
  onBlock?: (kind: 'code' | 'table' | 'block', text: string, held?: ViewInstance | null) => void;
  a11y?: {
    accessibilityActions: { name: string; label: string }[];
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => void;
  };
};
const PLAIN: BlockOptions = { selectable: true };

/** A list: each item's mark, softer than the text, and beside it what the item holds. */
function ListBlock({ node, theme, body, fx, opts }: { node: Node; theme: Theme; body: TextStyle; fx: Fx; opts: BlockOptions }) {
  // the marks' column grows with the text size, as the marks do
  const { fontScale } = useWindowDimensions();
  return (
    <View style={{ gap: ITEM_GAP }}>
      {node.children!.map((item, i) => {
        const task = taskOf(item);
        const mark = markOf(node, i, task?.ticked);
        return (
          <View key={item.position.start.offset} style={{ flexDirection: 'row' }}>
            <Text style={[body, { color: theme.ink2, width: markIndent(mark) * fontScale }]}>{mark}</Text>
            <View style={{ flex: 1, gap: ITEM_GAP }}>
              {(task?.children ?? item.children!).map((child) =>
                nestedBlock(child, theme, String(child.position.start.offset), body, fx, opts),
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function block(node: Node, theme: Theme, key: string, body: TextStyle, fx: Fx, opts: BlockOptions = PLAIN): ReactNode {
  const words = (size: number, bold = false) => inline(node.children, { theme, fx, size, tone: theme.ink, bold });
  if (node.type === 'paragraph')
    return (
      <Text key={key} selectable={opts.selectable} {...opts.a11y} style={[body, { color: theme.ink }]}>
        {words(body.fontSize!)}
      </Text>
    );
  if (node.type === 'heading') {
    const face = typoHeading[node.depth!];
    return (
      <Text key={key} selectable={opts.selectable} {...opts.a11y} accessibilityRole="header" style={{ ...face, color: theme.ink }}>
        {words(face.fontSize!, true)}
      </Text>
    );
  }
  if (node.type === 'code')
    return (
      <CodeBlock
        key={key}
        code={node.value!}
        selectable={opts.selectable}
        onLongPress={(held) => opts.onBlock?.('code', node.value!, held)}
      />
    );
  if (node.type === 'list') return <ListBlock key={key} node={node} theme={theme} body={body} fx={fx} opts={opts} />;
  if (node.type === 'blockquote')
    return (
      <View key={key} style={{ borderLeftWidth: 3, borderLeftColor: theme.line, paddingLeft: 12, gap: ITEM_GAP }}>
        {node.children!.map((child, i) => nestedBlock(child, theme, `${key}.${i}`, body, fx, opts))}
      </View>
    );
  if (node.type === 'table') return <TableBlock key={key} node={node} body={body} opts={opts} />;
  if (node.type === 'thematicBreak')
    return (
      <View key={key} style={{ marginVertical: 4 }}>
        <Hairline />
      </View>
    );
  // html and anything this renderer does not draw shows as its own text
  return (
    <Text key={key} selectable={opts.selectable} style={[body, { color: theme.ink }]}>
      {node.value ?? words(body.fontSize!)}
    </Text>
  );
}

/** Prose fades word by word; the rest of a block that arrives while the reply streams fades in whole. */
const PROSE = new Set(['paragraph', 'heading', 'list', 'blockquote']);

/** Nested code and rules have the same arrival policy as their top-level siblings. */
function nestedBlock(node: Node, theme: Theme, key: string, body: TextStyle, fx: Fx, opts: BlockOptions): ReactNode {
  const whole = fx && !PROSE.has(node.type) && node.position.start.offset >= fx.steps[0].at;
  return (
    <Animated.View key={key} entering={whole ? arrive : undefined}>
      {block(node, theme, '0', body, fx, { selectable: opts.selectable, onBlock: opts.onBlock })}
    </Animated.View>
  );
}

/** Text that may hold a link reference definition (also inside a quote or a list) or a footnote mark. */
const REACHES = /\]:|\[\^/;

/** One top-level block. A block wholly before the live steps gets no `fx`, so it is not drawn again while later words fade. */
const Block = memo(
  function Block({
    node,
    signature,
    theme,
    body,
    fx,
    whole,
    lift,
    opts,
  }: {
    node: Node;
    signature: string;
    theme: Theme;
    body: TextStyle;
    fx: Fx;
    whole: boolean;
    /** what the space above the block lacks of the usual one (a block under a heading), in points, below 0 */
    lift: number;
    opts: BlockOptions;
  }) {
    void signature;
    return (
      <Animated.View entering={whole ? arrive : undefined} style={lift ? { marginTop: lift } : undefined}>
        {block(node, theme, '0', body, fx, opts)}
      </Animated.View>
    );
  },
  (a, b) =>
    a.signature === b.signature &&
    a.theme === b.theme &&
    a.body === b.body &&
    a.fx === b.fx &&
    a.whole === b.whole &&
    a.lift === b.lift &&
    a.opts === b.opts,
);

/**
 * Parsed once per text. `reply` sets the transcript's prose, else a card's. `fade` makes a reply that is streaming fade in as Claude's
 * does: each word of `steps` fades over 400 ms from the moment its step showed (none under Reduce Motion), text already
 * shown never fades again, and code blocks and rules that arrive fade in whole.
 */
export const Markdown = memo(function Markdown({
  text,
  reply = false,
  fade = false,
  steps: given = [],
  selectable = true,
  a11y,
  onBlock,
  inPlace,
  holdNative = false,
}: {
  text: string;
  reply?: boolean;
  fade?: boolean;
  steps?: readonly Step[];
  /** prose is selectable whole by the system; a reply with its own select menu turns it off */
  selectable?: boolean;
  /** VoiceOver actions the reply's first block carries (its menu's Copy and Select Text) */
  a11y?: BlockOptions['a11y'];
  /** a long press on a code block or a table */
  onBlock?: BlockOptions['onBlock'];
  /** in-place selection: runs of prose are native text views iOS selects a range of; `copyMessage` is their own menu entry */
  inPlace?: { copyMessage: () => void; selectText: () => void };
  /** the reply is still arriving: its prose stays React text in the places the native runs will take, so the reply keeps its views when it ends */
  holdNative?: boolean;
}) {
  const theme = useTheme();
  const reduce = useReducedMotion();
  // Later reference definitions can change earlier nodes without changing their source slice.
  // Compute parsed identities once per text update, never on a fade frame.
  // Blocks that a blank line closed keep their nodes from one parse to the next: only the open block is read again (presentation/growingParse.ts)
  const parsed = useRef<GrowingParse | null>(null);
  const blocks = useMemo(() => {
    const grown = parsed.current ? parseGrowing(parsed.current, text) : parseWhole(text);
    parsed.current = grown.next;
    // a reference definition or a footnote can change a node far above it: only then is a node compared by all it holds
    const reaches = REACHES.test(text);
    return (grown.blocks as unknown as Node[]).map((node) => ({
      node,
      signature: reaches ? JSON.stringify(node) : signatureOf(node as unknown as MdNode, text),
    }));
  }, [text]);
  const body = reply ? REPLY : CARD;
  const gap = reply ? BLOCK_GAP : CARD_GAP;
  const animate = fade && !reduce;
  const steps = useSteadySteps(given);
  const live = useFading(steps, animate);
  const fx: Fx = useMemo(() => (live ? { steps, clock: frameClock, source: text } : null), [live, steps, text]);
  // in-place selection: stretches of prose become native text views, the other blocks stay as drawn here
  // and only once the words have finished fading in (a streamed reply fades as React blocks, then swaps to the same text as a native run)
  const selects = !!inPlace && nativeSelectableText() !== null;
  const native = selects && !live && !holdNative;
  const indexOf = useMemo(() => new Map(blocks.map((b, i) => [b.node, i])), [blocks]);
  const groups = useMemo((): ({ run: Node[]; index?: undefined } | { index: number; run?: undefined })[] => {
    const nodes = blocks.map((b) => b.node);
    if (!selects) return nodes.map((_, index) => ({ index }));
    return groupRuns(nodes).map((g) => ('run' in g ? { run: g.run } : { index: indexOf.get(g.block)! }));
  }, [blocks, selects, indexOf]);
  const first = useMemo(() => ({ selectable, a11y, onBlock, cells: native }), [selectable, a11y, onBlock, native]);
  const rest = useMemo(() => ({ selectable, onBlock, cells: native }), [selectable, onBlock, native]);
  return (
    <View style={{ gap }}>
      {/* the same views with or without the fade, so a reply that stops streaming keeps its blocks (and a selection in them) */}
      {groups.map((group) => {
        const draw = (i: number) => {
          const { node, signature } = blocks[i];
          const end = node.position.end.offset;
          const start = node.position.start.offset;
          const prose = PROSE.has(node.type);
          // a block the live steps have not reached keeps its drawing
          const blockFx = fx && end > steps[0].at ? fx : null;
          return (
            <Block
              key={start}
              node={node}
              signature={signature}
              theme={theme}
              body={body}
              fx={blockFx}
              whole={animate && !prose && steps.length > 0 && start >= steps[0].at}
              lift={blocks[i - 1]?.node.type === 'heading' ? HEADING_GAP - gap : 0}
              opts={i === 0 ? first : rest}
            />
          );
        };
        if (group.run) {
          // the run's blocks as React draws them, held until the native view has measured its text
          const fallback = <View style={{ gap }}>{group.run.map((node) => draw(indexOf.get(node)!))}</View>;
          return (
            <SelectableRun
              key={group.run[0].position.start.offset}
              blocks={group.run}
              copyMessage={inPlace!.copyMessage}
              selectText={inPlace!.selectText}
              fallback={fallback}
              hold={!native}
            />
          );
        }
        const node = blocks[group.index].node;
        const start = node.position.start.offset;
        const drawn = draw(group.index);
        // beside native runs a quote or a rule has no run to select in: a long press on it opens the reply's menu
        return selects && node.type !== 'code' && node.type !== 'table' ? (
          <Tap
            feel="none"
            key={start}
            accessible={false}
            onLongPress={() => nativeGate.touchedNative() || onBlock?.('block', blockText(node))}
            delayLongPress={350}
          >
            {drawn}
          </Tap>
        ) : (
          drawn
        );
      })}
    </View>
  );
});
