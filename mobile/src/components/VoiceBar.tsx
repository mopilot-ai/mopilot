// The composer's bar while someone speaks into it: × drops it, the meter shows it is heard and for how long, ✓ turns it into text; then, while the words are being made, that they are.
import { ActivityIndicator, Text, View } from 'react-native';
import type { Voice } from '../remote/useComposerVoice';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { t } from '../ui/i18n';
import { ComposerDisc, DISC } from './ComposerParts';
import { Icon } from './Icon';
import { Waveform } from './Waveform';

export function VoiceBar({ voice }: { voice: Voice }) {
  const theme = useTheme();
  const heard = voice.phase === 'recording';
  return (
    <>
      <ComposerDisc
        label={t(voice.phase === 'working' ? 'composer.cancelWords' : 'composer.dropRecording')}
        onPress={voice.cancel}
        icon={(colour) => <Icon name="xmark" glyph="×" size={14} color={colour} />}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        {heard ? (
          <Waveform meter={voice.meter} />
        ) : (
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ ...typo.subhead, color: theme.ink2 }}>
            {t(voice.phase === 'starting' ? 'composer.micStarting' : 'composer.makingWords')}
          </Text>
        )}
      </View>
      {heard ? (
        <ComposerDisc
          tone="ink"
          label={t('composer.stopRecording')}
          onPress={voice.finish}
          icon={(colour) => <Icon name="checkmark" glyph="✓" size={16} color={colour} />}
        />
      ) : (
        <View style={{ width: DISC, alignItems: 'center' }}>
          <ActivityIndicator color={theme.ink2} />
        </View>
      )}
    </>
  );
}
