// What is up with the computer, one tap from the line that says it (a chat's header, the Chats title): its state, what that means for this phone's messages, the one thing that can help, and the pages that find out more.
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useComputerState } from '../macLink';
import { computerNow } from '../presentation/computerNow';
import type { SettingsStart } from '../remote/useSettingsRoute';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { useTranslation } from '../ui/i18n';
import { BottomSheet } from './BottomSheet';
import { Group, GroupItem } from './Grouped';
import { OnFirstOpen } from './OnFirstOpen';

type Props = {
  open: boolean;
  onClose: () => void;
  /** Opens a page of Settings over this one; Back returns here. */
  page: (start: SettingsStart) => void;
};

export function ComputerSheet(props: Props) {
  return (
    <OnFirstOpen open={props.open}>
      <Body {...props} />
    </OnFirstOpen>
  );
}

function Body({ open, onClose, page }: Props) {
  const theme = useTheme();
  const { t } = useTranslation();
  const now = useComputerState();
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => void (here.current = false), []);
  if (!now) return null;
  const view = computerNow(now.state, Date.now());
  const go = (start: SettingsStart) => () => {
    onClose();
    page(start);
  };
  // the answer is the line itself (it changes, or it does not): a try that failed has nothing to add
  const retry = () => {
    setBusy(true);
    const done = () => here.current && setBusy(false);
    now.retry().then(done, done);
  };
  return (
    <BottomSheet open={open} title={view.name} onClose={onClose}>
      <View accessible accessibilityLiveRegion="polite" style={{ gap: 4, paddingBottom: 16 }}>
        <Text style={{ ...typo.calloutSemibold, color: theme.ink }}>{view.state}</Text>
        {view.body && <Text style={{ ...typo.subhead, color: theme.ink2 }}>{view.body}</Text>}
      </View>
      {(view.retry || view.sleeps) && (
        <Group>
          {view.retry && (
            <GroupItem
              key="retry"
              title={busy ? t('computer.trying') : t('computer.tryNow')}
              tone="link"
              onPress={busy ? undefined : retry}
            />
          )}
          {view.sleeps && <GroupItem key="awake" title={t('computer.keepAwake')} detail={t('computer.keepAwakeHow')} />}
        </Group>
      )}
      {view.pairId && (
        <Group>
          <GroupItem key="check" title={t('computer.troubleshoot')} end="chevron" onPress={go(`troubleshoot:${view.pairId}`)} />
          <GroupItem key="log" title={t('computer.log')} end="chevron" onPress={go(`log:${view.pairId}`)} />
          <GroupItem key="settings" title={t('computer.settings')} end="chevron" onPress={go(`computer:${view.pairId}`)} />
        </Group>
      )}
    </BottomSheet>
  );
}
