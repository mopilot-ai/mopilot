// The round glass Back at the left of a page's header; the accent dot says that another chat waits for the person.
import { useTheme } from '../theme';
import { GlassButton } from '../ui/ds/Glass';
import { Icon } from './Icon';

export function BackDisc({ label = 'Back', waiting = false, onPress }: { label?: string; waiting?: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <GlassButton label={label} value={waiting ? 'Another chat needs your input' : undefined} badge={waiting} onPress={onPress}>
      <Icon name="chevron.left" glyph="‹" size={20} color={theme.ink} />
    </GlassButton>
  );
}
