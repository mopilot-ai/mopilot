// The composer of a chat and of a new one: a glass capsule to tap at rest, a card with its controls while a message is written; one primary button that dictates, sends or stops, whichever is next.
import { type ComponentProps, type ComponentRef, type ReactNode, useEffect, useRef, useState } from 'react';
import { Keyboard, useWindowDimensions, View } from 'react-native';
import { usePerfRender } from '../perfLog';
import { useComposerGrowth } from '../remote/frameLift';
import type { Voice } from '../remote/useComposerVoice';
import { armRiseFrom } from '../sendOrigin';
import { useTheme } from '../theme';
import { typo } from '../typography';
import type { Rect } from '../ui/ds/popoverPlace';
import { useTranslation } from '../ui/i18n';
import { ComposerDisc, stopIcon } from './ComposerParts';
import { ComposerShell, composerSizes, fieldLines, OPEN_MARGIN } from './ComposerShell';
import { GrowingField } from './GrowingField';
import { Icon } from './Icon';
import { VoiceBar } from './VoiceBar';
import { TextInput } from '../ui/ds/TextInput';

/** The composer stands this far above the keyboard, and above what its page leaves to the home indicator. */
export const COMPOSER_FOOT = 8;

/** The box in window points. The dock that lifts it over the keyboard is moved natively, which a measure does not see: with the keyboard up, the box stands right above it. */
export function composerRect(measured: Rect, keyboardTop: number | undefined): Rect {
  return keyboardTop === undefined ? measured : { ...measured, y: Math.min(measured.y, keyboardTop - COMPOSER_FOOT - measured.height) };
}

export function Composer({
  draft,
  setDraft,
  placeholder,
  label = placeholder,
  focusKey = '',
  autoFocus = false,
  voice,
  onAttach,
  tray,
  carries = false,
  suggest,
  pills,
  running = false,
  disabled,
  stopDisabled = false,
  stopping = false,
  send,
  stop,
  fieldProps,
  sendLabel,
}: {
  draft: string;
  setDraft: (text: string) => void;
  placeholder: string;
  /** What a screen reader calls the field, where the placeholder alone says too little. */
  label?: string;
  /** A new key builds the field anew, so with `autoFocus` it takes the keyboard. */
  focusKey?: string;
  autoFocus?: boolean;
  /** Absent where the app has no microphone, and then there is no mic. */
  voice?: Voice;
  /** Opens the + menu, which grows out of the composer's box (in window points); absent where nothing can be added, and then there is no +. */
  onAttach?: (box: Rect) => void;
  /** What stands at the top of the card: quotes, files, skills, what is being got ready, what failed. Null when there is nothing. */
  tray?: ReactNode;
  /** The message carries something besides its words (a quote, a file, a skill): it is a message to send, also while its files are on their way. */
  carries?: boolean;
  /** The / and @ list, above the composer. It lies over the page and moves nothing. */
  suggest?: ReactNode;
  /** The model and what the agent may do, beside +, in the card. */
  pills?: ReactNode;
  /** A turn is running: with nothing written the primary button stops it; with a message it sends, and Stop stands beside it. */
  running?: boolean;
  /** The message cannot be sent now (busy, an upload under way, nothing written). */
  disabled: boolean;
  stopDisabled?: boolean;
  /** Stop was tapped and the turn has not ended yet: the button says so at once. */
  stopping?: boolean;
  send: () => void;
  /** Absent where no turn runs (a new chat), and then nothing stops. */
  stop?: () => void;
  /** More for the message field: the / and @ menus watch its caret and take its text themselves. */
  fieldProps?: Partial<ComponentProps<typeof TextInput>>;
  /** What the send button is called; a new chat starts instead of sending. */
  sendLabel?: string;
}) {
  usePerfRender('Composer');
  const { t } = useTranslation();
  const theme = useTheme();
  const window = useWindowDimensions();
  const box = useRef<ComponentRef<typeof View>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // a field built anew has its own focus: the one before it does not say goodbye
  const [focus, setFocus] = useState({ key: focusKey, on: autoFocus });
  const focused = focus.key === focusKey ? focus.on : autoFocus;
  const speaking = !!voice && voice.phase !== 'idle';
  const open = focused || !!draft || !!tray || speaking;
  const written = !!draft.trim() || carries;
  const { line, rest, card } = composerSizes(window.fontScale);
  // how much taller than an empty one the composer is: a send gives it all back to the chat's view, so the app's frame keeps it for the room under the sent message (the older page only)
  const growth = useComposerGrowth();
  useEffect(
    () => () => {
      if (growth) growth.extra = 0;
    },
    [growth],
  );
  const mic = (tone: 'ink' | 'plain') =>
    voice && (
      <ComposerDisc
        tone={tone}
        label={t('composer.dictate')}
        onPress={voice.start}
        icon={(colour) => <Icon name="mic" glyph="🎤" size={18} color={colour} />}
      />
    );
  const stopper = (tone: 'ink' | 'quiet') =>
    running &&
    stop && (
      <ComposerDisc
        tone={tone}
        label={t(stopping ? 'composer.stopping' : 'composer.stop')}
        disabled={stopDisabled || stopping}
        onPress={stop}
        icon={stopIcon(stopping)}
      />
    );
  const sender = (
    <ComposerDisc
      tone="ink"
      label={sendLabel ?? t('composer.send')}
      disabled={disabled}
      onPress={() => {
        armRiseFrom(box.current);
        send();
      }}
      icon={(colour) => <Icon name="arrow.up" glyph="↑" size={18} weight="semibold" color={colour} />}
    />
  );
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => {
        if (growth) growth.extra = Math.max(0, event.nativeEvent.layout.height - COMPOSER_FOOT - (focused ? card : rest));
      }}
      style={{ paddingBottom: COMPOSER_FOOT }}
    >
      {!!suggest && (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', left: OPEN_MARGIN, right: OPEN_MARGIN, bottom: '100%', paddingBottom: 8 }}
        >
          {suggest}
        </View>
      )}
      <ComposerShell
        open={open}
        boxRef={box}
        focus={() => input.current?.focus()}
        tray={tray}
        field={
          <GrowingField
            key={focusKey}
            input={TextInput}
            ref={input}
            minHeight={line}
            maxHeight={line * fieldLines(window.height, line, !!tray)}
            multiline
            autoFocus={autoFocus}
            placeholder={placeholder}
            placeholderTextColor={theme.ink3}
            accessibilityLabel={label}
            value={draft}
            onChangeText={setDraft}
            {...fieldProps}
            onFocus={(event) => {
              setFocus({ key: focusKey, on: true });
              fieldProps?.onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocus({ key: focusKey, on: false });
              fieldProps?.onBlur?.(event);
            }}
            style={{ ...typo.body, color: theme.ink, padding: 0, paddingTop: 0 }}
          />
        }
        start={
          onAttach && (
            <ComposerDisc
              label={t('composer.add')}
              onPress={() =>
                box.current?.measureInWindow((x, y, width, height) =>
                  onAttach(composerRect({ x, y, width, height }, Keyboard.metrics()?.screenY)),
                )
              }
              icon={(colour) => <Icon name="plus" glyph="+" size={18} color={colour} />}
            />
          )
        }
        pills={pills}
        end={
          written ? (
            // a follow-up written while a turn runs: Send queues it, and Stop stays beside it, not instead of it
            <>
              {stopper('quiet') || mic('plain')}
              {sender}
            </>
          ) : (
            <>
              {running && open && mic('plain')}
              {stopper('ink') || mic('ink') || sender}
            </>
          )
        }
        bar={speaking ? <VoiceBar voice={voice} /> : undefined}
      />
    </View>
  );
}
