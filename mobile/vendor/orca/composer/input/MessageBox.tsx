import { useRef, type ComponentProps, type ComponentRef, type ComponentType, type ReactNode, type RefObject } from 'react'
import {
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type ViewStyle
} from 'react-native'
import { colors, useMobileColorScheme } from '../../../../src/ui/composer/theme'
import { ComposerSendButton } from './ComposerSendButton'
import { composerInputStyles as styles, messageMinHeight } from './composer-input-styles'
import { useInputFocus } from './use-input-focus'

type ComposerTextInput = ComponentRef<typeof TextInput>

type MessageBoxProps = Omit<
  TextInputProps,
  'style' | 'placeholderTextColor' | 'selectionColor' | 'value' | 'onChangeText'
> & {
  value: string
  onChangeText: (text: string) => void
  inputRef?: RefObject<ComposerTextInput | null>
  /** Shows the round Send button at the end of the action row. */
  onSend?: () => void
  canSend?: boolean
  sending?: boolean
  sendAccessibilityLabel?: string
  /** Controls at the start of the action row. */
  leading?: ReactNode
  /** Controls at the end of the action row, before Send. */
  trailing?: ReactNode
  monospace?: boolean
  /** One pill-shaped row with its controls beside the text, for short replies. */
  inline?: boolean
  style?: StyleProp<ViewStyle>
  /** The field to draw in place of a plain TextInput (the phone's growing field). */
  field?: ComponentType<ComponentProps<typeof TextInput>>
}

// Multi-line text in the chat composer's box, with its controls in a row underneath.
export function MessageBox({
  value,
  onChangeText,
  inputRef,
  onSend,
  canSend = value.trim().length > 0,
  sending,
  sendAccessibilityLabel,
  leading,
  trailing,
  monospace = false,
  inline = false,
  style,
  field: Field = TextInput,
  editable = true,
  multiline = true,
  onFocus,
  onBlur,
  ...inputProps
}: MessageBoxProps): React.JSX.Element {
  useMobileColorScheme()
  const { fontScale } = useWindowDimensions()
  const ownRef = useRef<ComposerTextInput>(null)
  const ref = inputRef ?? ownRef
  const focus = useInputFocus({ onFocus, onBlur })
  const hasActions = leading !== undefined || trailing !== undefined || onSend !== undefined
  return (
    <View
      style={[
        styles.box,
        // A box with its own controls is marked by them, like the chat composer; a bare one by its edge.
        !hasActions && styles.formBox,
        !hasActions && focus.focused && styles.focused,
        inline && styles.inlineBox,
        style
      ]}
    >
      <View style={inline ? styles.inlineText : undefined}>
        <Field
          ref={ref}
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          multiline={multiline}
          textAlignVertical="top"
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.accentBlue}
          style={[
            styles.messageText,
            { minHeight: messageMinHeight(fontScale) },
            !hasActions && styles.formText,
            monospace && styles.mono,
            !editable && styles.disabled
          ]}
          {...inputProps}
          // Only a bare box draws a ring, so only it re-renders on focus.
          onFocus={hasActions ? onFocus : focus.onFocus}
          onBlur={hasActions ? onBlur : focus.onBlur}
        />
      </View>
      {hasActions ? (
        <View style={[styles.actionRow, inline && styles.inlineActions]}>
          {leading}
          <View style={styles.actionSpacer} />
          {trailing}
          {onSend ? (
            <ComposerSendButton
              onPress={onSend}
              canSend={canSend}
              sending={sending}
              label={sendAccessibilityLabel}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
