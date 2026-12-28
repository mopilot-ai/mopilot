// A message's long-press menu and its "Select Text" sheet: Copy takes the whole message, Select Text opens it as read-only text the system selects any range of (handles, Copy, Look Up, Translate, Share), as Claude for iOS does.
import { useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Text, TextInput, View, type ViewInstance } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { copyText } from '../platform/clipboard';
import { ownWords } from '../../../shared/quotedReply.mjs';
import { ReplyContext } from '../replyContext';
import { replyOn } from '../replyFlag';
import { useTranslation } from '../ui/i18n';
import { showActionMenu } from './ActionMenu';

function Sheet({ text, close }: { text: string; close: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingTop: 16,
            paddingBottom: 8,
          }}
        >
          <Text accessibilityRole="header" style={{ ...typo.title3, color: theme.ink }}>
            {t('message.selectText')}
          </Text>
          <Tap
            accessibilityRole="button"
            accessibilityLabel={t('message.done')}
            onPress={close}
            hitSlop={8}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={{ ...typo.body, color: theme.accent }}>{t('message.done')}</Text>
          </Tap>
        </View>
        {/* a read-only text view: iOS selects any range of it and offers Copy, Look Up, Translate and Share */}
        <TextInput
          multiline
          editable={false}
          scrollEnabled
          value={text}
          accessibilityLabel={text}
          style={{ flex: 1, paddingHorizontal: 16, paddingTop: 8, ...typo.body, color: theme.ink }}
        />
      </View>
    </Modal>
  );
}

/**
 * The menu a long press on a message opens, and the sheet it leads to (on a code block, table or quote it starts with Ask, where the chat has a composer). `copy` is what Copy puts on the clipboard (the message as written),
 * `plain` makes what Select Text shows (the message without its marks), when it is asked for. `a11y` is the same two actions for VoiceOver, to put on the message's first block.
 */
export function useMessageMenu(copy: string, plain: () => string, allowReply = true) {
  const { t } = useTranslation();
  const [selecting, setSelecting] = useState(false);
  // the chat's composer takes a quote: a code block, table or quote can be asked about whole, as selected words can (#5359)
  const ask = useContext(ReplyContext);
  const replies = !!ask && allowReply && replyOn();
  // What the menu does reads the latest copy, composer and words through this ref, so the functions below keep one identity for as long as the
  // message lives: a reply that streams hands them to every block, and a block is drawn again only when one of them changes.
  const latest = useRef({ copy, plain, ask, t });
  latest.current = { copy, plain, ask, t };
  const select = useCallback(() => setSelecting(true), []);
  const copyAll = useCallback(() => void copyText(latest.current.copy), []);
  // the whole message quoted into the composer, by its own words (not the quotes it replied with)
  const reply = useMemo(() => (replies ? () => latest.current.ask?.(ownWords(latest.current.copy)) : null), [replies]);
  /** `block`: the code block or table that was pressed, which the menu then offers to copy alone. */
  const show = useCallback(
    (block?: { kind: 'code' | 'table' | 'block'; text: string }, held?: ViewInstance | null) => {
      const { ask: asked, t: say } = latest.current;
      const actions = [
        ...(block && asked ? [{ label: say('message.ask'), icon: 'text.quote', run: () => asked(block.text) }] : []),
        ...(!block && reply ? [{ label: say('message.reply'), icon: 'arrowshape.turn.up.left', run: reply }] : []),
        ...(block && block.kind !== 'block'
          ? [
              block.kind === 'code'
                ? { label: say('message.copyCode'), icon: 'chevron.left.forwardslash.chevron.right', run: () => void copyText(block.text) }
                : { label: say('message.copyTable'), icon: 'tablecells', run: () => void copyText(block.text) },
            ]
          : []),
        { label: say('message.copy'), icon: 'doc.on.doc', run: copyAll },
        { label: say('message.selectText'), icon: 'character.cursor.ibeam', run: select },
      ];
      showActionMenu({ actions, cancel: say('message.cancel'), held });
    },
    [reply, copyAll, select],
  );
  const onBlock = useCallback(
    (kind: 'code' | 'table' | 'block', text: string, block?: ViewInstance | null) => show({ kind, text }, block),
    [show],
  );
  const a11y = useMemo(
    () => ({
      accessibilityActions: [
        ...(replies ? [{ name: 'reply', label: t('message.reply') }] : []),
        { name: 'copy', label: t('message.copy') },
        { name: 'selectText', label: t('message.selectText') },
      ],
      onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) =>
        e.nativeEvent.actionName === 'reply' ? reply?.() : e.nativeEvent.actionName === 'copy' ? copyAll() : select(),
    }),
    [replies, reply, copyAll, select, t],
  );
  const sheet: ReactNode = selecting ? <Sheet text={latest.current.plain()} close={() => setSelecting(false)} /> : null;
  /** goes on the view the whole message's menu stands beside; without it the menu stands at the finger */
  const held = useRef<ViewInstance>(null);
  const open = useCallback(() => show(undefined, held.current), [show]);
  return { open, held, onBlock, sheet, a11y, copyAll, select };
}
