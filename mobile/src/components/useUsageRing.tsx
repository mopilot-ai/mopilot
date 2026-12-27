// The usage ring in the home and chat headers (#6224): its button, drawn only while there is a figure that holds, and its sheet, which the screen draws over the page, with Settings › Usage behind "Usage details".
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, View } from 'react-native';
import type { Owned } from '../remote/client';
import { ringFigure, type GlanceTarget } from '../remote/usageGlance';
import { useUsageRead } from '../remote/useUsageGlance';
import type { RingMemory } from '../remote/lastKnown';
import { UsageScreen } from '../screens/SettingsUsage';
import { useTheme } from '../theme';
import { useTranslation } from '../ui/i18n';
import { text } from '../ui/settings/settingsAdapters';
import { BottomSheet } from './BottomSheet';
import { GLASS_SIZE } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { UsageRing } from './UsageRing';
import { useScreenInsets } from './ui';
import { UsageSheetBody } from './UsageSheet';

/** The full page behind "Usage details", clear of the status bar as the app's screens are. */
function DetailsPage({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const insets = useScreenInsets();
  return <View style={[{ flex: 1, backgroundColor: theme.bg }, insets]}>{children}</View>;
}

export function useUsageRing({
  request,
  online,
  target,
  identity,
  macName,
  last,
  learned,
}: {
  request: Owned;
  online: boolean;
  target: GlanceTarget;
  identity?: string;
  macName: string;
  /** What the ring last showed for this target: drawn until the computer answers, and then never again. */
  last?: RingMemory | null;
  /** The computer's answer, as the ring will draw it from now on (null: no ring). */
  learned?: (now: RingMemory | null) => void;
}): { button: ReactNode; sheet: ReactNode /** the figure in percent, for the drawer's Usage row */; used: number | null } {
  useTranslation();
  const { glance, answered } = useUsageRead(request, online, target, identity);
  // a window's reset passes while the screen is open: the clock changes what is drawn, never what is read
  const [now, setNow] = useState(Date.now);
  const ticking = !!(glance || last);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new reading takes the clock again, so its windows are judged against now
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [ticking, glance]);
  useEffect(() => {
    if (answered)
      learned?.(
        glance && { windows: glance.windows.map(({ usedPercent, resetsAt, at, stale }) => ({ usedPercent, resetsAt, at, stale })) },
      );
  }, [answered, glance, learned]);
  const { chatId, harness, model } = target;
  const owner = useMemo(() => ({ request, online, chatId, harness, model, identity }), [request, online, chatId, harness, model, identity]);
  const [panel, setPanel] = useState<{ owner: typeof owner; mode: 'sheet' | 'details' } | null>(null);
  const shown = panel?.owner === owner ? panel.mode : null;
  const setShown = (mode: 'sheet' | 'details' | null) => setPanel(mode ? { owner, mode } : null);
  // what a chat last showed is only for the first reading of its screen: once the computer has answered, a pick (another agent, model or login) never brings it back
  const answeredFor = useRef<string | undefined | null>(null);
  if (answered) answeredFor.current = chatId;
  const remembered = answeredFor.current === chatId ? null : (last ?? null);
  // before the answer the figure is the one the chat last had (a window whose reset has passed since is not drawn); it opens its sheet only once the answer is in
  const figure = ringFigure(answered ? glance : online ? remembered : null, now);
  return {
    used: figure ? figure.used : null,
    button: figure ? (
      <Tap
        accessibilityRole="button"
        accessibilityLabel={text('ring.label', { n: figure.used })}
        onPress={() => answered && setShown('sheet')}
        style={{ width: GLASS_SIZE, height: GLASS_SIZE, alignItems: 'center', justifyContent: 'center' }}
      >
        <UsageRing figure={figure} />
      </Tap>
    ) : null,
    sheet:
      shown && glance ? (
        <>
          <BottomSheet open={shown === 'sheet'} title={text('ring.title')} onClose={() => setShown(null)}>
            <UsageSheetBody glance={glance} now={now} macName={macName} details={() => setShown('details')} />
          </BottomSheet>
          {shown === 'details' && (
            <Modal visible animationType="slide" onRequestClose={() => setShown(null)}>
              <DetailsPage>
                <UsageScreen request={request} online={online} name={macName} back={() => setShown(null)} />
              </DetailsPage>
            </Modal>
          )}
        </>
      ) : null,
  };
}
