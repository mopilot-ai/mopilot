import { useState } from 'react'
import { Text, View } from 'react-native'
import { Tap } from '../../../../src/ui/ds/Tap'
import { copy } from '../../../../src/ui/composer/copy'
import { themedStyleSheet, useMobileColorScheme } from '../../../../src/ui/composer/theme'
import { queuedMessageStyles } from './queuedMessageStyles'

const keepAsIs = () => {}

// A clipped message opens in place on tap, inside the queue's own capped scroller. The tappable is React Native's own pressable (`none`):
// the native button gets no touch over selectable text, whose long press (Copy) iOS handles itself.
export function QueuedCardText({
  text,
  lines,
  expanded,
  onToggle
}: {
  text: string
  /** Lines shown before the ellipsis. */
  lines: number
  expanded: boolean
  onToggle: () => void
}): React.JSX.Element {
  useMobileColorScheme()
  const [clipped, setClipped] = useState(false)
  const measure = (
    <Text
      style={[queuedMessageStyles.bodyText, styles.measure]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onTextLayout={(event) => setClipped(event.nativeEvent.lines.length > lines)}
    >
      {text}
    </Text>
  )
  const shown = (
    <Text selectable style={queuedMessageStyles.bodyText} numberOfLines={expanded ? undefined : lines}>
      {text}
    </Text>
  )
  return (
    <View style={styles.probeBounds}>
      {measure}
      {clipped || expanded ? (
        <Tap
          feel="none"
          testID="queued-card-text"
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityHint={
            expanded
              ? copy('composer.queued.showLess')
              : copy('composer.queued.showMore')
          }
          onPress={onToggle}
          // a hold is the text's own: it must not open or close the card as the finger lifts
          onLongPress={keepAsIs}
        >
          {shown}
        </Tap>
      ) : (
        shown
      )}
    </View>
  )
}

const styles = themedStyleSheet(() => ({
  // Clip the full-text probe so it cannot stretch the queue's scroll range.
  probeBounds: {
    overflow: 'hidden'
  },
  measure: {
    position: 'absolute',
    left: 0,
    right: 0,
    opacity: 0
  }
}))
