// The words of a reply's paragraph, heading or cell as nested Text that wraps as one paragraph: emphasis, inline code, links, and the words still fading in while the reply streams.
import { createContext, Fragment, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { Linking, Text } from 'react-native';
import { ChatLinkContext, chatIdOfLink } from '../chatLinks';
import { monoFamily } from '../fonts';
import type { FrameClock } from '../presentation/frameClock';
import { codeSize } from '../presentation/replyLayout';
import { splitFades, withAlpha, type Step } from '../presentation/wordFade';
import type { Theme } from '../theme';
import { typoWeight } from '../typography';
import { useTranslation } from '../ui/i18n';
import { openable, showLinkMenu } from './linkMenu';

/** A node of a reply's Markdown tree, with what the renderers read of it. */
export type MarkdownNode = {
  type: string;
  /** where the node starts in the text: a stable key for a node among its siblings */
  position: { start: { offset: number }; end: { offset: number } };
  value?: string;
  url?: string;
  alt?: string | null;
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  children?: MarkdownNode[];
  /** a table's column alignment */
  align?: (('left' | 'right' | 'center') | null)[];
};

/** The words still fading in, as a block sees them: the steps that revealed the text and the clock the fading words read the frame's time from (the object is the same from one frame to the next, so a block is drawn once a step, not once a frame). */
export type Fx = { steps: readonly Step[]; clock: FrameClock; source: string } | null;

/** What stands around inline content: the palette, the words still fading in, the size and colour of the text, and whether it is bold. */
export type Around = { theme: Theme; fx: Fx; size: number; tone: string; bold?: boolean };

/** Text that may quote someone else's words (MoMo's notices quote mail): its links read as their words, never as a link to tap. */
export const PlainLinks = createContext(false);

/** How strong a link's underline is beside its words: there for an eye that does not see the colour, quiet for one that does. */
export const UNDERLINE = 0.4;

/** A link: a MoPilot chat opens in the app; any other link goes to iOS. A long press offers Open and Copy link. */
export function LinkText({ url, color, children }: { url: string; color: string; children: ReactNode }) {
  const plain = useContext(PlainLinks);
  const openChat = useContext(ChatLinkContext);
  const { t } = useTranslation();
  if (plain) return <>{children}</>;
  const chatId = chatIdOfLink(url);
  const open = () => {
    if (chatId) openChat?.(chatId);
    else if (openable(url)) void Linking.openURL(url).catch(() => undefined);
  };
  const words = { open: t('message.openLink'), copy: t('message.copyLink'), cancel: t('message.cancel') };
  const menu = () => showLinkMenu(url, words, chatId || openable(url) ? open : null);
  return (
    <Text
      accessibilityRole="link"
      onPress={open}
      onLongPress={menu}
      style={{ color, textDecorationLine: 'underline', textDecorationColor: withAlpha(color, UNDERLINE) }}
    >
      {children}
    </Text>
  );
}

/** A text node while words fade: it reads the frame's time itself, so only the words fading are drawn again on a frame. */
function FadingText({ node, fx, tone }: { node: MarkdownNode; fx: NonNullable<Fx>; tone: string }) {
  // the store only says that a frame passed; the time is read here, so words that begin to fade draw from now
  useSyncExternalStore(fx.clock.subscribe, fx.clock.frame);
  const start = node.position.start.offset;
  const end = node.position.end.offset;
  const parts = splitFades(node.value!, start, end, fx.steps, Date.now(), fx.source.slice(start, end));
  let offset = 0;
  return (
    <>
      {parts.map((part) => {
        const key = offset;
        offset += part.text.length;
        return part.alpha === 1 ? (
          part.text
        ) : (
          <Text key={key} style={{ color: withAlpha(tone, part.alpha) }}>
            {part.text}
          </Text>
        );
      })}
    </>
  );
}

/** Inline content (text, emphasis, code, links) as nested Text, which wraps as one paragraph. Inline code takes the line height of the text around it, so a line of code is as tall as any other. */
export function inline(nodes: MarkdownNode[] | undefined, around: Around, key = ''): ReactNode[] {
  const { theme, fx, size, tone, bold } = around;
  return (nodes ?? []).map((node, i) => {
    const k = `${key}${i}`;
    const inside = (more?: Partial<Around>) => inline(node.children, { ...around, ...more }, `${k}.`);
    if (node.type === 'text')
      return fx ? <FadingText key={k} node={node} fx={fx} tone={tone} /> : <Fragment key={k}>{node.value}</Fragment>;
    if (node.type === 'html') return <Fragment key={k}>{node.value}</Fragment>;
    if (node.type === 'break') return <Fragment key={k}>{'\n'}</Fragment>;
    if (node.type === 'inlineCode')
      return (
        <Text
          key={k}
          style={{ fontFamily: monoFamily(), fontSize: codeSize(size), fontWeight: bold ? typoWeight.semibold : typoWeight.medium }}
        >
          {fx ? <FadingText node={node} fx={fx} tone={tone} /> : node.value}
        </Text>
      );
    if (node.type === 'strong')
      return (
        <Text key={k} style={{ fontWeight: typoWeight.semibold }}>
          {inside({ bold: true })}
        </Text>
      );
    if (node.type === 'delete')
      return (
        <Text key={k} style={{ textDecorationLine: 'line-through' }}>
          {inside()}
        </Text>
      );
    if (node.type === 'emphasis')
      return (
        <Text key={k} style={{ fontStyle: 'italic' }}>
          {inside()}
        </Text>
      );
    if (node.type === 'link')
      return (
        <LinkText key={k} url={node.url!} color={theme.accent}>
          {inside({ tone: theme.accent })}
        </LinkText>
      );
    // an image reads as its description; anything else inline (a reference link) as its text
    if (node.type === 'image' || node.type === 'imageReference') return <Fragment key={k}>{node.alt}</Fragment>;
    return <Fragment key={k}>{inside()}</Fragment>;
  });
}
