// The usage ring in the home and chat headers (#6224): its button, drawn only while there is a figure that holds, and its sheet, which the screen draws over the page, with Settings › Usage behind "Usage details".
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Modal, View } from 'react-native';
import type { Owned } from '../remote/client';
import { ringFigure, type GlanceTarget } from '../remote/usageGlance';
import { useUsageGlance } from '../remote/useUsageGlance';
import { UsageScreen } from '../screens/SettingsUsage';
import { useTheme } from '../theme';
import { useTranslation } from '../ui/i18n';
import { text } from '../ui/settings/settingsAdapters';
import { BottomSheet } from './BottomSheet';
import { GlassCircle } from './Glass';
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
}: {
  request: Owned;
  online: boolean;
  target: GlanceTarget;
  identity?: string;
  macName: string;
}): { button: ReactNode; sheet: ReactNode } {
  useTranslation();
  const glance = useUsageGlance(request, online, target, identity);
  // a window's reset passes while the screen is open: the clock changes what is drawn, never what is read
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!glance) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [glance]);
  const { chatId, harness, model } = target;
  const owner = useMemo(() => ({ request, online, chatId, harness, model, identity }), [request, online, chatId, harness, model, identity]);
  const [panel, setPanel] = useState<{ owner: typeof owner; mode: 'sheet' | 'details' } | null>(null);
  const shown = panel?.owner === owner ? panel.mode : null;
  const setShown = (mode: 'sheet' | 'details' | null) => setPanel(mode ? { owner, mode } : null);
  const figure = ringFigure(glance, now);
  return {
    button: figure ? (
      <GlassCircle label={text('ring.label', { n: figure.used })} onPress={() => setShown('sheet')}>
        <UsageRing figure={figure} />
      </GlassCircle>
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
