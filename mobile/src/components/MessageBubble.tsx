// One message of a chat as Claude's transcript draws it: the reply full width with no bubble, revealed word by word; your messages in their bubble, with their pictures above it; a long press offers Copy and Select Text.
import { memo, useMemo } from 'react';
import { heartbeatMessage } from '../../../shared/heartbeatMessage.mjs';
import type { QuotedPart } from '../../../shared/quotedContext.mjs';
import { View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { Markdown, type BlockOptions } from './Markdown';
import { NativeReply } from './NativeReply';
import { useNativeReply } from '../presentation/nativeReply';
import { selectableText } from '../presentation/replyText';
import { useMessageMenu } from './SelectText';
import { inPlaceSelection } from '../platform/inPlaceSelection';
import { nativeGate } from '../presentation/nativeGate';
import { UserText } from './UserText';
import { useStreamRevealSteps } from '../useStreamReveal';
import { authoredCardOf, authoredTitle } from './AuthoredCard';
import { useTranslation } from '../ui/i18n';
import { MessageImages } from './MessageImages';
import { AuthoredLine } from './QuietRow';
import { QuotedParts } from './QuotedParts';
import { QuietNote } from './TurnNotes';
import { YourBubble } from './YourBubble';

/** `user` and `liveUser` are yours, `assistant` and `preview` (still live) the agent's; any other is a note. */
type Role = 'user' | 'assistant' | 'preview' | 'liveUser' | string;

/** A reply's Markdown. Text that arrives while it streams is paced and each new word fades in; shown text never fades again. */
function Reply(props: ReplyProps) {
  // the development switch (Settings › About › performance) picks the renderer; the native one paces and fades the words itself
  return useNativeReply() ? (
    <NativeReply text={props.text} streaming={props.streaming} copyMessage={props.copyMessage} />
  ) : (
    <TodayReply {...props} />
  );
}

type ReplyProps = {
  id: string;
  text: string;
  streaming: boolean;
  a11y: BlockOptions['a11y'];
  onBlock: BlockOptions['onBlock'];
  inPlace?: { copyMessage: () => void; selectText: () => void };
  /** the reply is still arriving: its prose stays React text, in the places the native runs will take */
  holdNative?: boolean;
  copyMessage?: () => void;
};

function TodayReply({ id, text, streaming, a11y, onBlock, inPlace, holdNative }: ReplyProps) {
  const { shown, steps } = useStreamRevealSteps(id, text, streaming);
  // the reply's own long-press menu selects any range of it, so its prose is not selectable whole by the system
  return (
    <Markdown
      text={shown}
      reply
      fade
      steps={steps}
      selectable={false}
      a11y={a11y}
      onBlock={onBlock}
      inPlace={inPlace}
      holdNative={holdNative}
    />
  );
}

// memoized on its strings, so a long thread re-renders only the row a streamed delta changed
export const MessageBubble = memo(function MessageBubble({
  role,
  text: rawText,
  id = '',
  streaming = false,
  images = 0,
  messageId,
  pictures,
  quoted,
}: {
  role: Role;
  text: string;
  /** names the row, so the replies streaming at once keep their own reveal */
  id?: string;
  /** the reply may still grow: what arrives is paced */
  streaming?: boolean;
  /** how many pictures the message carries, fetched from the computer by `messageId` */
  images?: number;
  messageId?: string;
  /** pictures this phone already holds (a message not sent yet), drawn instead of fetched */
  pictures?: string[];
  /** what a message of yours quotes, above its words */
  quoted?: QuotedPart[];
}) {
  const { t } = useTranslation();
  const mine = role === 'user' || role === 'liveUser';
  const text = useMemo(
    () => (role === 'assistant' || role === 'preview' ? heartbeatMessage(rawText, streaming) : rawText),
    [rawText, role, streaming],
  );
  const menu = useMessageMenu(text, () => (mine ? text : selectableText(text)), mine || (role === 'assistant' && !streaming));
  // a reply still streaming keeps its React blocks and their per-word fade; it becomes a native run you select in place once the turn has ended
  const native = inPlaceSelection() && !streaming;
  // handed over from the first frame of the reply (held back as React text until it ends), so the reply keeps its views when it ends
  const selects = inPlaceSelection();
  const inPlace = useMemo(
    () => (selects ? { copyMessage: menu.copyAll, selectText: menu.select } : undefined),
    [selects, menu.copyAll, menu.select],
  );
  // what MoPilot itself wrote into the chat is a one-line card, never a bubble of envelope text
  const authored = mine ? authoredCardOf(text) : null;
  if (authored) return <AuthoredLine title={authoredTitle(authored, t)} body={authored.body} />;
  if (!mine && role !== 'assistant' && role !== 'preview') return <QuietNote text={text} />;
  const attached = mine && (pictures?.length || images) ? <MessageImages itemId={messageId} count={images} local={pictures} /> : null;
  const quotes = !!quoted?.length;
  const worded = !!text.trim();
  // pictures alone: the tiles are the message
  if (attached && !worded && !quotes) return attached;
  // a touch starts with no native view under it: a run that is shown says so after this, and then its own menu answers a long press
  const touch = {
    onTouchStartCapture: () => nativeGate.touch(false),
    onTouchEnd: nativeGate.release,
    onTouchCancel: nativeGate.release,
  };
  if (mine)
    return (
      <>
        {attached}
        <YourBubble ref={menu.held} {...touch}>
          <Tap feel="none" accessible={false} onLongPress={menu.open} delayLongPress={350}>
            {quotes && (
              <View style={worded && { marginBottom: 8 }}>
                <QuotedParts parts={quoted} />
              </View>
            )}
            {/* a bubble's own label names who it is from */}
            {(worded || !quotes) && (
              <UserText
                text={text}
                label={t(role === 'user' ? 'transcript.youSaid' : 'transcript.youSaidLive', { text })}
                a11y={menu.a11y}
              />
            )}
          </Tap>
          {menu.sheet}
        </YourBubble>
      </>
    );
  return (
    <View {...touch} style={{ alignSelf: 'stretch', maxWidth: '100%' }}>
      {/* a long press opens Copy and Select Text, unless a native run under the finger answers it itself (a press on React text, or beside the runs, is never left with nothing); the press may start before the run has said that it is there */}
      <Tap
        feel="none"
        accessible={false}
        onLongPress={!native ? menu.open : () => (nativeGate.touchedNative() ? nativeGate.awaitMenu(menu.open) : menu.open())}
        delayLongPress={350}
      >
        {/* not one merged element: each block reads as its rendered text, and a link in it stays reachable */}
        <Reply
          id={id}
          text={text}
          streaming={streaming}
          a11y={menu.a11y}
          onBlock={menu.onBlock}
          inPlace={inPlace}
          holdNative={streaming}
          copyMessage={menu.copyAll}
        />
      </Tap>
      {menu.sheet}
    </View>
  );
});
