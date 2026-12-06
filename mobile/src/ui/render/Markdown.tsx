// A reply's Markdown as native elements (plan R7): the vendored parser's tree drawn block by block, every link and image waiting for a tap, nothing from the text ever run or loaded.
import type { Blockquote, FootnoteDefinition, Image, List, Paragraph, RootContent, Text as TextNode } from 'mdast';
import { Fragment, memo, type ReactNode, useMemo, useRef, useState } from 'react';
import { Text, type TextStyle, View } from 'react-native';
import Animated, { Easing, FadeIn } from 'react-native-reanimated';
import { codeFenceClosed } from '../../../vendor/orca/render/markdown/code-nodes';
import { type MobileMarkdownTreeCache, parseGrowingMobileMarkdownTree } from '../../../vendor/orca/render/markdown/growing-tree';
import { dur, ease } from '../ds';
import { Tap } from '../ds/Tap';
import { Code } from './Code';
import {
  type BlockA11y,
  type BlockKind,
  type EngineLoader,
  type KatexEngine,
  type MermaidEngine,
  type NativeProse,
  type RenderActions,
  type RenderStrings,
  type RenderTheme,
} from './contract';
import { annotate } from './fade';
import { type Ctx, type Fx, imageLabel, Inline, placed, WEB } from './Inline';
import { Katex } from './Katex';
import { Mermaid } from './Mermaid';
import { groupRuns } from './runs';
import { TableView } from './Table';
import { useFade } from './useFade';

const CALLOUT = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

/** The picture a paragraph of nothing but images shows: its description and host, tappable when the screen opens pictures. Nothing is fetched. */
function ImageBlock({ node, ctx }: { node: Image; ctx: Ctx }) {
  const { theme } = ctx;
  const open = ctx.actions.openImage;
  const openable = open !== undefined && WEB.test(node.url);
  const host = /^https?:\/\/([^/?#]*)/i.exec(node.url)?.[1];
  return (
    <Tap
      accessibilityRole="image"
      accessibilityLabel={imageLabel(node, ctx.strings)}
      disabled={!openable}
      onPress={() => open?.(node.url, node.alt ?? '')}
      style={{ borderWidth: 1, borderColor: theme.line, backgroundColor: theme.sunken, borderRadius: 10, padding: 12, gap: 2 }}
    >
      <Text style={{ color: theme.ink, fontFamily: theme.fonts.sans, fontSize: theme.sizes.body }}>{node.alt || ctx.strings.image}</Text>
      <Text style={{ color: theme.inkMuted, fontFamily: theme.fonts.sans, fontSize: theme.sizes.small }}>{host}</Text>
    </Tap>
  );
}

/** A `> [!NOTE]` quote: its kind, and the quote's blocks without the marker line. Null for an ordinary quote. `rel` is told where the cut text node sits. */
function callout(node: Blockquote, rel?: WeakMap<object, number>): { title: string; body: RootContent[] } | null {
  const first = node.children[0];
  const lead = first?.type === 'paragraph' ? first.children[0] : undefined;
  const marker = lead?.type === 'text' ? CALLOUT.exec(lead.value) : null;
  if (!marker) return null;
  const paragraph = first as Paragraph;
  const text: TextNode = { ...(lead as TextNode), value: (lead as TextNode).value.slice(marker[0].length) };
  // the words after the marker sit where they sat in the reply's plain text
  rel?.set(text, rel.get(lead as TextNode)! + marker[0].length);
  const rest = node.children.slice(1);
  const alone = text.value === '' && paragraph.children.length === 1;
  return {
    title: marker[1]!.charAt(0).toUpperCase() + marker[1]!.slice(1).toLowerCase(),
    body: alone ? rest : [{ ...paragraph, children: [text, ...paragraph.children.slice(1)] }, ...rest],
  };
}

function Blocks({ nodes, ctx, text }: { nodes: readonly RootContent[]; ctx: Ctx; text: TextStyle }) {
  return <>{placed(nodes).map(({ item, key }) => block(item, key, ctx, text))}</>;
}

function ListView({ node, ctx, text }: { node: List; ctx: Ctx; text: TextStyle }) {
  const { theme } = ctx;
  // the mark and its gap indent the text as far as a native run indents it, so a reply that swaps to native text does not move
  const marker = { ...text, color: theme.inkMuted, minWidth: 14 };
  return (
    <View style={{ gap: 4 }}>
      {placed(node.children).map(({ item, key }, at) => (
        <View key={key} style={{ flexDirection: 'row', gap: 6 }}>
          {item.checked == null ? (
            <Text style={marker}>{node.ordered ? `${node.start! + at}.` : '•'}</Text>
          ) : (
            // a task's read-only box: VoiceOver says "checkbox, checked" and the box holds no text to read
            <View
              accessible
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.checked, disabled: true }}
              style={{
                width: 14,
                minHeight: 14,
                marginTop: Math.max(0, ((text.lineHeight as number) - 14) / 2),
                marginRight: 4,
                borderWidth: 1.5,
                borderColor: item.checked ? theme.link : theme.inkFaint,
                borderRadius: 3,
                backgroundColor: item.checked ? theme.link : 'transparent',
              }}
            />
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <Blocks nodes={item.children} ctx={ctx} text={text} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** The pictures of a paragraph of nothing but pictures (a picture block each); null for a paragraph with words, where a picture stays in the line. */
function pictures(node: Paragraph): Image[] | null {
  const images = node.children.filter((child): child is Image => child.type === 'image');
  const only =
    images.length > 0 && node.children.every((child) => child.type === 'image' || (child.type === 'text' && !child.value.trim()));
  return only ? images : null;
}

function block(node: RootContent, key: string, ctx: Ctx, text: TextStyle, a11y?: BlockA11y): ReactNode {
  const { theme } = ctx;
  const ink = text.color as string;
  if (node.type === 'paragraph') {
    // a picture block names its address's host: text that may quote someone else's shows the description alone
    const images = ctx.plainLinks ? null : pictures(node);
    if (images)
      return (
        <View key={key} style={{ gap: 6 }}>
          {placed(images).map(({ item, key: at }) => (
            <ImageBlock key={at} node={item} ctx={ctx} />
          ))}
        </View>
      );
    return (
      <Text key={key} selectable={ctx.selectable} {...a11y} style={text}>
        <Inline nodes={node.children} ctx={ctx} color={ink} />
      </Text>
    );
  }
  if (node.type === 'heading') {
    return (
      <Text key={key} selectable={ctx.selectable} {...a11y} accessibilityRole="header" style={{ ...text, ...theme.headings[node.depth] }}>
        <Inline nodes={node.children} ctx={ctx} color={ink} />
      </Text>
    );
  }
  if (node.type === 'blockquote') {
    const note = callout(node, ctx.fx?.rel);
    return (
      <View
        key={key}
        style={{
          borderLeftWidth: 3,
          borderLeftColor: note ? theme.link : theme.quoteBar,
          paddingLeft: 10,
          gap: 6,
          ...(note ? { backgroundColor: theme.sunken, paddingVertical: 6, paddingRight: 8 } : null),
        }}
      >
        {note && <Text style={{ ...text, color: theme.link, fontWeight: theme.weights.semibold }}>{note.title}</Text>}
        <Blocks nodes={note?.body ?? node.children} ctx={ctx} text={note ? text : { ...text, color: theme.inkMuted }} />
      </View>
    );
  }
  if (node.type === 'code') {
    const lang = node.lang ?? undefined;
    // a diagram is drawn when its fence is closed and the reply has stopped: every token would otherwise redraw it
    if (lang?.toLowerCase() === 'mermaid' && !ctx.streaming && codeFenceClosed(node))
      return (
        <Mermaid
          key={key}
          source={node.value}
          theme={theme}
          strings={ctx.strings}
          load={ctx.loadMermaid}
          onLongPress={ctx.onBlock && longPress(ctx, 'code', node)}
        />
      );
    // an open fence is still arriving: colouring it again at every step would redo the whole block, so it waits for its close
    return (
      <Code
        key={key}
        code={node.value}
        language={lang}
        highlight={codeFenceClosed(node)}
        selectable={ctx.selectable}
        theme={theme}
        strings={ctx.strings}
        actions={ctx.actions}
        onLongPress={ctx.onBlock && longPress(ctx, 'code', node)}
      />
    );
  }
  if (node.type === 'math')
    return (
      <Katex
        key={key}
        tex={node.value}
        display
        theme={theme}
        strings={ctx.strings}
        load={ctx.loadKatex}
        onLongPress={ctx.onBlock && longPress(ctx, 'block', node)}
      />
    );
  if (node.type === 'list') return <ListView key={key} node={node} ctx={ctx} text={text} />;
  if (node.type === 'table') return <TableView key={key} node={node} ctx={ctx} text={text} />;
  if (node.type === 'thematicBreak')
    return <View key={key} style={{ borderBottomWidth: 1, borderBottomColor: theme.line, marginVertical: 4 }} />;
  // a footnote's text, after its number
  const note = node as FootnoteDefinition;
  return (
    <View key={key} style={{ flexDirection: 'row', gap: 6 }}>
      <Text style={{ ...text, color: theme.inkMuted, fontSize: theme.sizes.small }}>{`${note.label}.`}</Text>
      <View style={{ flex: 1, gap: 4 }}>
        <Blocks nodes={note.children} ctx={ctx} text={{ ...text, fontSize: theme.sizes.small }} />
      </View>
    </View>
  );
}

/** Prose fades word by word; the rest of a block that arrives while the reply streams fades in whole. */
const PROSE = new Set(['paragraph', 'heading', 'list', 'blockquote', 'footnoteDefinition']);
const arriveWhole = (node: RootContent) => (node.type === 'paragraph' ? pictures(node) !== null : !PROSE.has(node.type));

/** A block that is not prose (a code block, a table, a rule, a picture) arrives while the reply streams fading in on the enter curve. */
const arrive = FadeIn.duration(dur.base).easing(Easing.bezier(...ease.enter));

const longPress = (ctx: Ctx, kind: BlockKind, node: RootContent) => () => {
  const open = () => ctx.onBlock?.(kind, node);
  if (ctx.native) ctx.native.press(open);
  else open();
};

/**
 * One top-level block; a block finished while the reply streams keeps its node, so it is not drawn again. Only a block the
 * live steps reach gets `fx` (new each frame, so it redraws); `waiting` is a code block's "the reply is still arriving".
 */
const Block = memo(function Block({
  node,
  ctx,
  text,
  fx,
  whole,
  waiting,
  a11y,
}: {
  node: RootContent;
  ctx: Ctx;
  text: TextStyle;
  fx: Fx;
  whole: boolean;
  waiting: boolean;
  a11y?: BlockA11y;
}) {
  const drawn = block(node, '0', fx || waiting ? { ...ctx, streaming: waiting, fx } : ctx, text, a11y);
  // decided when the block first mounts: adding or taking away the wrapper later would mount the block again
  const [arrives] = useState(whole);
  return arrives ? <Animated.View entering={arrive}>{drawn}</Animated.View> : drawn;
});

export const Markdown = memo(function Markdown(props: {
  source: string;
  /** the reply is still arriving: open markup is closed for the draw and a diagram waits as code */
  streaming?: boolean;
  /**
   * Words that arrive fade in (about Claude Desktop's 400 ms, linear) and a block that is not prose, arriving after this
   * mounted, fades in whole. What the reply already showed never fades again. Pass it from the row that shows a reply
   * streaming; a reply that mounts finished draws as it always did. Fades already running play out if it turns false.
   */
  fade?: boolean;
  /** the caller is catching up: what arrives now shows at once, and the fades already running play out */
  hold?: boolean;
  /** the time (ms) the fade runs on, the real clock unless a test drives it */
  clock?: () => number;
  theme: RenderTheme;
  strings: RenderStrings;
  actions: RenderActions;
  tone?: 'sans' | 'serif';
  loadMermaid?: EngineLoader<MermaidEngine>;
  loadKatex?: EngineLoader<KatexEngine>;
  /** prose is selectable whole by the system (the default); a reply with its own select menu turns it off */
  selectable?: boolean;
  /** VoiceOver actions the reply's first block carries (its menu's Copy and Select Text) */
  a11y?: BlockA11y;
  /** a long press on a code block, a table or a block no native run holds */
  onBlock?: (kind: BlockKind, node: RootContent) => void;
  /** links and images read as their words, with nothing to tap or hold and no address (text that may quote someone else's) */
  plainLinks?: boolean;
  /** in-place selection: stretches of prose and table cells drawn as native text views, once nothing is fading */
  native?: NativeProse;
}) {
  const {
    source,
    streaming = false,
    fade = false,
    hold = false,
    clock = Date.now,
    theme,
    strings,
    actions,
    tone = 'sans',
    loadMermaid,
    loadKatex,
    selectable = true,
    a11y,
    onBlock,
    native,
    plainLinks = false,
  } = props;
  // blocks finished in the last parse are kept for the next one of the same text grown longer
  const cache = useRef<MobileMarkdownTreeCache | null>(null);
  const root = useMemo(() => {
    const parsed = parseGrowingMobileMarkdownTree(cache.current, source, streaming);
    cache.current = parsed.cache;
    return parsed.root;
  }, [source, streaming]);
  // where the text of each block sits in the reply's plain text: the words' fade is keyed on it
  const plain = useMemo(() => annotate(root), [root]);
  const live = useFade(plain.total, source, fade && !hold, clock);
  // a row that mounts with its reply (history) never animates; a block arriving after it mounted may
  const armed = useRef(fade).current;
  const mounted = useRef(root.children.length).current;
  const serif = tone === 'serif';
  const body: TextStyle = useMemo(() => {
    const fontSize = serif ? theme.sizes.body : (theme.sizes.sans ?? theme.sizes.body);
    return {
      color: theme.ink,
      fontFamily: serif ? theme.fonts.serif : theme.fonts.sans,
      fontSize,
      lineHeight: serif ? Math.round(fontSize * 1.55) : (theme.sizes.sansLine ?? Math.round(fontSize * 1.45)),
    };
  }, [theme, serif]);
  // native text swaps in only once nothing is arriving or fading
  const selecting = live || streaming ? undefined : native;
  const ctx = useMemo<Ctx>(
    () => ({ theme, strings, actions, streaming: false, loadMermaid, loadKatex, selectable, onBlock, native: selecting, plainLinks }),
    [theme, strings, actions, loadMermaid, loadKatex, selectable, onBlock, selecting, plainLinks],
  );
  const gap = serif ? 12 : 8;
  const draw = (item: RootContent, at: number, moved = false) => {
    const span = plain.blocks[at]!;
    // a block the live steps have not reached keeps its drawing
    const fx: Fx =
      live && PROSE.has(item.type) && span.end > live.steps[0]!.at
        ? { steps: live.steps, now: live.now, base: span.start, rel: span.rel }
        : null;
    return (
      <Block
        key={String(at)}
        node={item}
        ctx={ctx}
        text={body}
        fx={fx}
        // a block drawn again inside the reply's own press wrapper has already arrived
        whole={!moved && !hold && armed && at >= mounted && arriveWhole(item)}
        waiting={streaming && item.type === 'code'}
        a11y={at === 0 ? a11y : undefined}
      />
    );
  };
  // beside native runs a quote or a rule has no run to select in: a long press on it opens the reply's menu
  const alone = (item: RootContent, at: number) =>
    selecting && onBlock && item.type !== 'code' && item.type !== 'table' ? (
      <Tap key={String(at)} feel="none" accessible={false} delayLongPress={350} onLongPress={longPress(ctx, 'block', item)}>
        {draw(item, at, true)}
      </Tap>
    ) : (
      draw(item, at)
    );
  return (
    <View style={{ gap }}>
      {selecting
        ? groupRuns(root.children, (item) => !arriveWhole(item) && selecting.fits(item)).map((group) =>
            group.run ? (
              <Fragment key={String(group.at)}>
                {selecting.run(group.run, <View style={{ gap }}>{group.run.map((item, i) => draw(item, group.at + i))}</View>)}
              </Fragment>
            ) : (
              alone(group.block, group.at)
            ),
          )
        : root.children.map((item, at) => draw(item, at))}
    </View>
  );
});
