// The rebuilt reply renderer as the app mounts it behind `chatV2()`: it takes the classic Markdown's props and wires ui/render to the app's chat links, clipboard, link menu and in-place selection.
import { useContext, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { ChatLinkContext } from '../chatLinks';
import { copyText } from '../platform/clipboard';
import { nativeSelectableText } from '../platform/selectableText';
import { nativeGate } from '../presentation/nativeGate';
import { inRun } from '../presentation/proseRuns';
import { blockText } from '../presentation/replyText';
import { useTranslation } from '../ui/i18n';
import type { BlockKind, NativeProse, RenderActions } from '../ui/render/contract';
import { ThemedMarkdown } from '../ui/render/connected';
import { linkOpener, showLinkMenu } from './linkMenu';
import type { BlockOptions } from './Markdown';
import { SelectableCell } from './SelectableCell';
import { SelectableRun } from './SelectableRun';

type Node = Parameters<typeof blockText>[0];

export type MarkdownV2Props = {
  text: string;
  serif?: boolean;
  fade?: boolean;
  /** the caller's reveal steps: none while it shows text without a fade (history, or catching up after time away) */
  steps?: readonly unknown[];
  selectable?: boolean;
  a11y?: BlockOptions['a11y'];
  onBlock?: BlockOptions['onBlock'];
  inPlace?: { copyMessage: () => void; selectText: () => void };
  /** the text may quote someone else's words (`PlainLinks`): links read as their words, never as a link to tap */
  plainLinks?: boolean;
};

export function MarkdownV2({
  text,
  serif = false,
  fade = false,
  steps,
  selectable = true,
  a11y,
  onBlock,
  inPlace,
  plainLinks = false,
}: MarkdownV2Props) {
  const openChat = useContext(ChatLinkContext);
  const { t } = useTranslation();
  const reduce = useReducedMotion();
  const actions = useMemo<RenderActions>(() => {
    const words = { open: t('message.openLink'), copy: t('message.copyLink'), cancel: t('message.cancel') };
    return {
      openLink: (url) => linkOpener(url, openChat)?.(),
      linkMenu: Platform.OS === 'ios' ? (url) => showLinkMenu(url, words, linkOpener(url, openChat)) : undefined,
      copy: (code) => void copyText(code),
    };
  }, [openChat, t]);
  // a reply's row builds these anew on every render: read through a ref, so a finished block is not drawn again for them
  const menu = useRef({ onBlock, inPlace });
  menu.current = { onBlock, inPlace };
  const selects = !!inPlace;
  const native = useMemo<NativeProse | undefined>(() => {
    if (!selects || nativeSelectableText() === null) return undefined;
    const copyMessage = () => menu.current.inPlace?.copyMessage();
    const selectText = () => menu.current.inPlace?.selectText();
    return {
      fits: (node) => inRun(node as Node),
      run: (blocks, fallback) => (
        <SelectableRun blocks={blocks as Node[]} copyMessage={copyMessage} selectText={selectText} fallback={fallback} />
      ),
      cell: (cell, header, align, openTable, fallback) => (
        <SelectableCell cell={cell as Node} header={header} align={align} selectTable={openTable} fallback={fallback} />
      ),
      press: (open) => void (nativeGate.touchedNative() || open()),
      pressTable: (open) => (nativeGate.touchedNative() ? nativeGate.awaitMenu(open) : open()),
      scrollStart: () => nativeGate.touch(false),
    };
  }, [selects]);
  const menus = !!onBlock;
  const block = useMemo(
    () => (menus ? (kind: BlockKind, node: unknown) => menu.current.onBlock?.(kind, blockText(node as Node)) : undefined),
    [menus],
  );
  return (
    <ThemedMarkdown
      source={text}
      tone={serif ? 'serif' : 'sans'}
      fade={fade && !reduce}
      hold={steps !== undefined && steps.length === 0}
      selectable={selectable}
      a11y={a11y}
      onBlock={block}
      // a native run would draw the links as links again
      native={plainLinks ? undefined : native}
      plainLinks={plainLinks}
      actions={actions}
    />
  );
}
