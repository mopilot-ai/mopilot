// The inline content of a reply (text, emphasis, code, links, images, inline formulas) as nested native Text, and what every block of it shares.
import type { Image, PhrasingContent, RootContent, Text as TextNode } from 'mdast';
import { Fragment, type ReactNode } from 'react';
import { Text, type TextStyle } from 'react-native';
import type {
  EngineLoader,
  KatexEngine,
  MermaidEngine,
  NativeProse,
  BlockKind,
  RenderActions,
  RenderStrings,
  RenderTheme,
} from './contract';
import { say } from './contract';
import { splitFades, withAlpha, type Step } from './fade';
import { Katex } from './Katex';

/** The words still fading in, as one top-level block sees them: the live steps, the frame's time, and where its text nodes sit in the reply's plain text. */
export type Fx = { steps: readonly Step[]; now: number; base: number; rel: WeakMap<object, number> } | null;

export type Ctx = {
  theme: RenderTheme;
  strings: RenderStrings;
  actions: RenderActions;
  /** a closed mermaid fence is drawn only once the reply has stopped arriving (a code block's own copy: see Block) */
  streaming: boolean;
  /** set on the blocks the live steps reach: their text draws word by word */
  fx?: Fx;
  loadMermaid?: EngineLoader<MermaidEngine>;
  loadKatex?: EngineLoader<KatexEngine>;
  /** prose the system selects whole; a reply with its own select menu turns it off */
  selectable: boolean;
  onBlock?: (kind: BlockKind, node: RootContent) => void;
  native?: NativeProse;
  /** links and images are only their words: nothing to tap, no address shown */
  plainLinks?: boolean;
};

/** Links a tap may pass on: the web, mail, a phone number and a MoPilot chat. Anything else (`javascript:`, `data:`, `file:`, a relative path) is only its text. */
export const OPENABLE = /^(?:https?:|mailto:|tel:|mopilot:)/i;
export const WEB = /^https?:\/\//i;

/** Items with a key that names their place: a reply's blocks only ever grow at the end, so the place is the identity. */
export function placed<T>(items: readonly T[]): { item: T; key: string }[] {
  const out: { item: T; key: string }[] = [];
  for (const item of items) out.push({ item, key: String(out.length) });
  return out;
}

/** `color` is the ink the text would have, which its faded words are drawn in at their alpha. */
export function Inline({ nodes, ctx, color }: { nodes: readonly PhrasingContent[]; ctx: Ctx; color: string }) {
  return <>{placed(nodes).map(({ item, key }) => phrase(item, key, ctx, color))}</>;
}

/** A text node's words: opaque ones as the text itself, the ones still fading as nested Text in the ink at their alpha. VoiceOver reads the same words. */
function words(node: TextNode, key: string, ctx: Ctx, color: string): ReactNode {
  const { fx } = ctx;
  if (!fx) return <Fragment key={key}>{node.value}</Fragment>;
  let offset = 0;
  return (
    <Fragment key={key}>
      {splitFades(node.value, fx.base + fx.rel.get(node)!, fx.steps, fx.now).map((part) => {
        const at = offset;
        offset += part.text.length;
        return part.alpha === 1 ? (
          part.text
        ) : (
          <Text key={at} style={{ color: withAlpha(color, part.alpha) }}>
            {part.text}
          </Text>
        );
      })}
    </Fragment>
  );
}

/** What an image says without loading: its description, or the word "image". */
export const imageLabel = (node: Image, strings: RenderStrings) => (node.alt ? say(strings.imageNamed, { alt: node.alt }) : strings.image);

function phrase(node: PhrasingContent, key: string, ctx: Ctx, color: string): ReactNode {
  const { theme } = ctx;
  const inner = (children: readonly PhrasingContent[], ink = color) => <Inline nodes={children} ctx={ctx} color={ink} />;
  if (node.type === 'text') return words(node, key, ctx, color);
  if (node.type === 'break') return <Fragment key={key}>{'\n'}</Fragment>;
  if (node.type === 'strong' || node.type === 'emphasis' || node.type === 'delete') {
    const style: TextStyle =
      node.type === 'strong'
        ? { fontWeight: theme.weights.semibold }
        : node.type === 'emphasis'
          ? { fontStyle: 'italic' }
          : { textDecorationLine: 'line-through' };
    return (
      <Text key={key} style={style}>
        {inner(node.children)}
      </Text>
    );
  }
  if (node.type === 'inlineCode')
    return (
      <Text
        key={key}
        style={{
          fontFamily: theme.fonts.mono,
          fontSize: theme.sizes.small,
          // a native run takes a paragraph's leading from its first character: inline code is led as it is there
          lineHeight: theme.sizes.smallLine,
          color: theme.codeInk,
          backgroundColor: theme.sunken,
        }}
      >
        {node.value}
      </Text>
    );
  if (node.type === 'link') {
    if (ctx.plainLinks) return <Fragment key={key}>{inner(node.children)}</Fragment>;
    const menu = ctx.actions.linkMenu;
    // a link the person cannot follow (script, data, a file) is its words, unless the screen can still offer to copy it
    if (!OPENABLE.test(node.url.trim()) && !menu) return <Fragment key={key}>{inner(node.children)}</Fragment>;
    return (
      <Text
        key={key}
        accessibilityRole="link"
        onPress={() => ctx.actions.openLink(node.url)}
        onLongPress={menu && (() => menu(node.url))}
        style={{ color: theme.link, textDecorationLine: 'underline' }}
      >
        {inner(node.children, theme.link)}
      </Text>
    );
  }
  if (node.type === 'image') {
    if (ctx.plainLinks) return <Fragment key={key}>{node.alt || ctx.strings.image}</Fragment>;
    const open = ctx.actions.openImage;
    // an image inside a line of text is its description, a control only when the screen can show it
    return (
      <Text
        key={key}
        accessibilityRole="link"
        accessibilityLabel={imageLabel(node, ctx.strings)}
        onPress={open && WEB.test(node.url) ? () => open(node.url, node.alt ?? '') : undefined}
        style={{ color: theme.inkMuted }}
      >
        {node.alt || ctx.strings.image}
      </Text>
    );
  }
  if (node.type === 'inlineMath')
    return <Katex key={key} tex={node.value} display={false} theme={theme} strings={ctx.strings} load={ctx.loadKatex} />;
  // the footnote's number, small beside the word it belongs to
  return (
    <Text key={key} style={{ color: theme.link, fontSize: theme.sizes.small }}>
      {(node as { label?: string | null; identifier: string }).label}
    </Text>
  );
}
