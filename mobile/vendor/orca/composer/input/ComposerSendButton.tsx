import { ActivityIndicator } from 'react-native'
import { Tap } from '../../../../src/ui/ds/Tap'
import { ArrowUp } from '../../../../src/ui/composer/icons'
import { colors, feedback, useMobileColorScheme } from '../../../../src/ui/composer/theme'
import { COMPOSER_CONTROL_HIT_SLOP, composerInputStyles as styles } from './composer-input-styles'

export function ComposerSendButton({
  onPress,
  onLongPress,
  canSend,
  sending = false,
  label = 'Send'
}: {
  onPress: () => void
  /** A hold offers more ways to send; absent, a hold is a plain press. */
  onLongPress?: () => void
  canSend: boolean
  sending?: boolean
  label?: string
}): React.JSX.Element {
  useMobileColorScheme()
  const enabled = canSend && !sending
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled, busy: sending }}
      // react-native-web maps aria-busy but not accessibilityState.busy.
      aria-busy={sending}
      style={[styles.sendButton, !canSend && styles.sendButtonDisabled]}
      dimTo={feedback.pressedOpacity}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!enabled}
      hitSlop={COMPOSER_CONTROL_HIT_SLOP}
    >
      {sending ? (
        <ActivityIndicator size="small" color={colors.bgBase} />
      ) : (
        <ArrowUp size={19} color={canSend ? colors.bgBase : colors.textMuted} strokeWidth={2.4} />
      )}
    </Tap>
  )
}
