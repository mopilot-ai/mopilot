// The app's switch: the system's own, with one look on every page. On is ink like a button, not the accent: a switch must not be the loudest thing on
// a quiet page.
import { Switch as NativeSwitch, type SwitchProps } from 'react-native';
import { useTheme } from '../../theme';

export function Switch(props: Omit<SwitchProps, 'trackColor' | 'thumbColor'> & { value: boolean; accessibilityLabel: string }) {
  const theme = useTheme();
  return (
    <NativeSwitch
      {...props}
      // React Native puts its switch at the top of a row, whatever the row asks for: it stands level with the words beside it
      style={[{ alignSelf: 'center' }, props.style]}
      trackColor={{ true: theme.btn, false: theme.fill2 }}
      // the track of a switch that is on is light in the dark theme, where the system's white thumb would not show; off, the system draws it
      thumbColor={props.value ? theme.btnInk : undefined}
    />
  );
}
