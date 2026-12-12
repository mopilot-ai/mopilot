// The chat's composer drawn as the rebuilt phone's pill: field, then + and the model pill, keyboard, mic and Send or Stop; the props, labels and send rules are the classic composer's (plan R6, D13).
import { type ComponentProps, type ComponentRef, type ReactNode, useRef, useState } from 'react';
import { ActivityIndicator, type LayoutChangeEvent, StyleSheet, TextInput, type TextStyle, View } from 'react-native';
import { GrowingField } from '../../components/GrowingField';
import { KeyboardMinimize } from '../../components/KeyboardMinimize';
import { armRise, measureTop } from '../../sendOrigin';
import { v2Id } from '../flag';
import { MessageBox } from '../../../vendor/orca/composer/input/MessageBox';
import { Mic, Plus, Square, X } from './icons';
import { RoundControl } from './controls';
import { copy, useCopyLanguage } from './copy';
import { useGrowthReport } from './useGrowthReport';
import { usePerfRender } from '../../perfLog';
import { colors, radii, spacing, themedStyleSheet, useMobileColorScheme } from './theme';

export type ComposerProps = {
  draft: string;
  setDraft: (text: string) => void;
  placeholder: string;
  /** A new key remounts the field, so it takes focus. */
  focusKey: string;
  autoFocus: boolean;
  /** What the mic opens (the voice note), told whether it is showing where it acts on that; absent where the app has no media, and then there is no mic. */
  menu?: ReactNode | ((open: boolean) => ReactNode);
  /** Opens the Add to session sheet; absent where the app has no media, and then there is no + button. */
  onAttach?: () => void;
  /** The attached files, as thumbnails at the top of the box. */
  tray?: ReactNode;
  /** Keeps the menu open while something in it (a recording, a transcript) is still going on. */
  menuOpen?: boolean;
  /** Always shown above the box: the attached files, the / and @ menus. */
  above?: ReactNode;
  /** In the box's bar after the +: the model pill. */
  bar?: ReactNode;
  /** A turn is running (working, or waiting for you): with nothing typed the round button stops it; with text it sends, and a smaller Stop sits beside it. */
  running: boolean;
  /** The message cannot be sent now (busy, an upload under way, or nothing typed). */
  disabled: boolean;
  stopDisabled: boolean;
  /** Stop was asked for and the turn has not ended yet: the round button shows a spinner and cannot be pressed again. */
  stopping?: boolean;
  send: () => void;
  /** Absent where no turn runs (a new chat), and then nothing stops. */
  stop?: () => void;
  /** More for the message field: a screen that watches the caret (the / and @ menus) takes the text and the selection itself. */
  fieldProps?: Partial<ComponentProps<typeof TextInput>>;
  /** What the round send button is called; a new chat starts instead of sending. */
  sendLabel?: string;
  /** Files are attached and ready: they send without words. */
  attached?: boolean;
  /** The pill rests on the bottom of its container instead of taking a row of it; the list behind it adds `pillInset(height, keyboardHeight)` of room. */
  floating?: boolean;
  /** The pill's measured height, each time it changes (only while `floating`). */
  onHeight?: (height: number) => void;
  /** Nothing but the field is in the composer (no quote, no skill, no / or @ menu): with an empty field it is at its resting height. */
  bare?: boolean;
};

/** What a field takes from the screen: all of it but the look, which the pill owns. */
export function fieldPassthrough(fieldProps: ComposerProps['fieldProps']): Partial<ComponentProps<typeof TextInput>> {
  const { style: _style, ...rest } = fieldProps ?? {};
  return rest;
}

type FieldBoxProps = ComponentProps<typeof MessageBox>;

/** The pill's field grows and shrinks over the app's own transition (#4986), up to the copied box's tallest. */
function Growing({ style, ...props }: ComponentProps<typeof TextInput>) {
  const flat = StyleSheet.flatten(style) as TextStyle;
  return <GrowingField input={TextInput} minHeight={Number(flat.minHeight)} maxHeight={Number(flat.maxHeight)} {...props} style={style} />;
}

export function Composer({
  draft,
  setDraft,
  placeholder,
  focusKey,
  autoFocus,
  menu,
  menuOpen,
  onAttach,
  tray,
  above,
  bar,
  running,
  disabled,
  stopDisabled,
  stopping: stopRequested = false,
  send,
  stop,
  fieldProps,
  sendLabel = copy('composer.send'),
  attached = false,
  floating = false,
  onHeight,
  bare = true,
}: ComposerProps) {
  usePerfRender('Composer');
  useCopyLanguage();
  useMobileColorScheme();
  const [open, setOpen] = useState(false);
  // words or files: either is a message to send, and with one of them a running turn shows Send, not only Stop
  const typed = !!draft.trim() || !!attached;
  const stopping = running && !typed;
  const shown = open || !!menuOpen;
  const box = useRef<ComponentRef<typeof View>>(null);
  const stopLabel = copy('composer.stop');
  const report = useGrowthReport(bare && !draft && !attached && !shown);
  const onLayout = floating && onHeight ? (event: LayoutChangeEvent) => onHeight(event.nativeEvent.layout.height) : undefined;
  return (
    <View testID={v2Id('composer')} onLayout={report} style={[styles.inset, floating ? styles.floating : styles.docked]}>
      {above}
      {/* mounted even when closed, so a recording in it is not cut off by closing the menu */}
      {menu && <View style={[styles.menu, { display: shown ? 'flex' : 'none' }]}>{typeof menu === 'function' ? menu(shown) : menu}</View>}
      <View ref={box} onLayout={onLayout} style={styles.pill}>
        {/* straight in the pill: a tray with nothing in it takes no room, and what it holds is spaced by the pill's gap */}
        {tray}
        <MessageBox
          key={focusKey}
          autoFocus={autoFocus}
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          value={draft}
          onChangeText={setDraft}
          {...(fieldPassthrough(fieldProps) as Partial<FieldBoxProps>)}
          field={Growing}
          style={styles.bare}
          canSend={!disabled}
          sendAccessibilityLabel={sendLabel}
          onSend={
            stopping
              ? undefined
              : () => {
                  armRise(measureTop(box.current));
                  send();
                }
          }
          leading={
            <>
              {onAttach && (
                <RoundControl label={copy('composer.add')} onPress={onAttach}>
                  <Plus size={18} color={colors.textPrimary} />
                </RoundControl>
              )}
              {bar}
            </>
          }
          trailing={
            <>
              <KeyboardMinimize />
              {menu && (
                <RoundControl
                  label={shown ? copy('composer.closeDictation') : copy('composer.dictate')}
                  disabled={!!menuOpen}
                  onPress={() => setOpen(!shown)}
                >
                  {shown ? <X size={18} color={colors.textPrimary} /> : <Mic size={18} color={colors.textPrimary} />}
                </RoundControl>
              )}
              {/* a follow-up is typed while a turn runs: Send takes it, and Stop stays beside it, not instead of it */}
              {running && typed && (
                <RoundControl
                  small
                  label={stopRequested ? copy('composer.stopping') : stopLabel}
                  disabled={stopDisabled || stopRequested}
                  onPress={stop!}
                >
                  {stopRequested ? <ActivityIndicator color={colors.textPrimary} /> : <Square size={13} color={colors.textPrimary} />}
                </RoundControl>
              )}
              {stopping && (
                <RoundControl
                  strong
                  label={stopRequested ? copy('composer.stopping') : stopLabel}
                  disabled={stopDisabled || stopRequested}
                  onPress={stop!}
                >
                  {stopRequested ? <ActivityIndicator color={colors.bgBase} /> : <Square size={14} color={colors.bgBase} />}
                </RoundControl>
              )}
            </>
          }
        />
      </View>
    </View>
  );
}

const styles = themedStyleSheet(() => ({
  inset: { paddingHorizontal: spacing.md, paddingTop: 6, paddingBottom: spacing.sm, gap: spacing.sm },
  docked: { flexShrink: 1, minHeight: 0, backgroundColor: colors.bgBase },
  floating: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  menu: { gap: spacing.sm },
  // the pill: an opaque surface with a soft shadow; the copied box inside it is stripped to the field and its action row
  pill: {
    flexShrink: 0,
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.floating,
    borderWidth: 1,
    borderColor: colors.composerBorder,
    backgroundColor: colors.composerSurface,
    boxShadow: '0px 2px 12px rgba(0, 0, 0, 0.08)',
  },
  bare: { padding: 0, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent' },
}));
