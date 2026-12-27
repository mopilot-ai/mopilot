// The app's text field: it keeps its own text and is written to only when the app changed it. React Native's writes the whole text back after every letter, which takes out or moves letters typed meanwhile.
import { type ComponentRef, type Ref, useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  codegenNativeCommands,
  TextInput as NativeField,
  Platform,
  StyleSheet,
  type TextInputProps,
  useWindowDimensions,
} from 'react-native';

export type TextInputRef = ComponentRef<typeof NativeField>;
type Commands = {
  /** Ignored by the field when it has changed since `event`: what was typed then is on its way here, and wins. A null text and a negative position leave theirs alone. */
  setTextAndSelection: (field: TextInputRef, event: number, text: string | null, start: number, end: number) => void;
};
const commands = codegenNativeCommands<Commands>({ supportedCommands: ['setTextAndSelection'] });

type Props = TextInputProps & { ref?: Ref<TextInputRef> };

/** The field being typed in, as a touch names its target; null while there is none. */
export const focusedField = () => NativeField.State.currentlyFocusedInput() ?? null;

/** `value`, when given, is the text as the app has it, updated at once by `onChangeText`; one it did not take is put back. `selection` is a position asked for once, not held. */
export function TextInput({ value, ...given }: Props) {
  // an empty field of several lines adds its placeholder to its name by itself (iOS): the same words as its name would be said twice
  const twice = Platform.OS === 'ios' && given.multiline && !value && given.accessibilityLabel === given.placeholder;
  const props = twice ? { ...given, accessibilityLabel: undefined } : given;
  return value === undefined ? <NativeField {...props} /> : <OwnText {...props} value={value} />;
}

function OwnText({ value, selection, onChange, onChangeText, ref, ...props }: Props & { value: string }) {
  const field = useRef<TextInputRef | null>(null);
  // the first text there is stays the one React knows: a new one there is a write like any other. Without any, React Native measures an empty field for good, and it never grows
  const [drawn, setDrawn] = useState(value);
  if (!drawn && value) setDrawn(value);
  // what stands in the field: as drawn, as it last said, or as it was last told
  const stands = useRef(value);
  const event = useRef(0);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const { color, fontFamily, fontSize, fontWeight, lineHeight } = StyleSheet.flatten(props.style) ?? {};
  const look = [color, fontFamily, fontSize, fontWeight, lineHeight, useWindowDimensions().fontScale].join();
  const lastLook = useRef(look);
  useLayoutEffect(() => {
    const el = field.current;
    // letters keep the look they were typed in, and a new look makes React Native put `drawn` back: the text is set anew
    const again = lastLook.current !== look;
    lastLook.current = look;
    const write = again || value !== stands.current;
    if (!el || (!write && !selection)) return;
    stands.current = value;
    if (again) commands.setTextAndSelection(el, event.current, '', -1, -1);
    commands.setTextAndSelection(el, event.current, write ? value : null, selection?.start ?? -1, selection?.end ?? selection?.start ?? -1);
  });
  const both = useCallback(
    (el: TextInputRef | null) => {
      field.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  return (
    <NativeField
      {...props}
      ref={both}
      defaultValue={drawn}
      onChange={(e) => {
        event.current = e.nativeEvent.eventCount;
        stands.current = e.nativeEvent.text;
        onChange?.(e);
        onChangeText?.(e.nativeEvent.text);
        changed();
      }}
    />
  );
}
