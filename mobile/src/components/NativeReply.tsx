// A reply drawn by one native Fabric markdown view (react-native-enriched-markdown, T3's fork): the whole reply is parsed, laid out, selected and faded in by native code, so streaming adds no React work per word and a chat of long replies mounts a handful of views instead of one per block.
import { memo, useContext, useMemo } from 'react';
import { Platform, useWindowDimensions, View, StyleSheet } from 'react-native';
import { EnrichedMarkdownText, type MarkdownStyle, type TextContextMenuItem } from 'react-native-enriched-markdown';
import { ChatLinkContext } from '../chatLinks';
import { ReplyContext } from '../replyContext';
import { SideChatContext } from '../sideChat';
import { useTheme } from '../theme';
import { replyStyle } from '../presentation/replyStyle';
import { spacing } from '../ui/ds/tokens';
import { namedMonoFamily } from '../fonts';
import { useTranslation } from '../ui/i18n';
import { linkOpener, showLinkMenu } from './linkMenu';

/**
 * The text, whether it still streams, and `copyMessage`, which the menu of a selection offers beside Ask and Side chat.
 * The native view paces and fades the arriving words itself: a gradient trail 15 characters long, one change a frame, never a lump.
 */
export const NativeReply = memo(function NativeReply({
  text,
  streaming,
  copyMessage,
}: {
  text: string;
  streaming: boolean;
  copyMessage?: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { fontScale } = useWindowDimensions();
  const openChat = useContext(ChatLinkContext);
  const reply = useContext(ReplyContext);
  const side = useContext(SideChatContext);
  const markdownStyle = useMemo(() => {
    const style = replyStyle(theme, { monoFamily: namedMonoFamily(), hairline: StyleSheet.hairlineWidth }) as MarkdownStyle;
    // the bullet is centred on the gap's edge and scales with the system text size, so the gap must too
    return { ...style, list: { ...style.list, gapWidth: spacing.sm * fontScale } };
  }, [theme, fontScale]);
  const words = useMemo(() => ({ open: t('message.openLink'), copy: t('message.copyLink'), cancel: t('message.cancel') }), [t]);
  const items = useMemo((): TextContextMenuItem[] => {
    const out: TextContextMenuItem[] = [];
    if (reply) out.push({ text: t('message.ask'), icon: 'arrowshape.turn.up.left', onPress: ({ text: picked }) => reply(picked) });
    if (side && 'start' in side)
      out.push({ text: t('message.sideChat'), icon: 'bubble.left', onPress: ({ text: picked }) => side.start(picked) });
    if (copyMessage) out.push({ text: t('message.copyMessage'), icon: 'doc.on.doc', onPress: () => copyMessage() });
    return out;
  }, [reply, side, copyMessage, t]);
  const streamingConfig = useMemo(
    () => ({
      animation: { type: 'gradient' as const, length: 15 },
      smooth: true,
      tableMode: 'progressive' as const,
      codeBlockMode: 'progressive' as const,
    }),
    [],
  );
  const accessibilityLabels = useMemo(() => ({ codeBlock: { wrap: t('message.wrapLines'), unwrap: t('message.unwrapLines') } }), [t]);
  return (
    <View style={{ flexShrink: 1, minWidth: 0 }}>
      <EnrichedMarkdownText
        markdown={text}
        flavor="github"
        markdownStyle={markdownStyle}
        streaming={streaming}
        streamingConfig={streamingConfig}
        selectable
        containerStyle={{ flexShrink: 1, minWidth: 0 }}
        contextMenuItems={items}
        accessibilityLabels={accessibilityLabels}
        md4cFlags={{ latexMath: false, underline: false }}
        onLinkPress={({ url }) => linkOpener(url, openChat)?.()}
        onLinkLongPress={Platform.OS === 'ios' ? ({ url }) => showLinkMenu(url, words, linkOpener(url, openChat)) : undefined}
      />
    </View>
  );
});
