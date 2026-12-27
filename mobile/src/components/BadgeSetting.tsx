// Settings › Notifications: the opt-in app icon badge. The system is asked only when it is turned on; a refusal is said under the row.
import { useState } from 'react';
import { Switch } from '../ui/ds/Switch';
import { appBadge, type Badge, useBadgeOn } from '../badge';
import { Group, GroupItem } from './Grouped';

export const BADGE_REFUSED = 'Allow badges for MoPilot in your phone’s Settings.';

export function BadgeSetting() {
  const badge = appBadge();
  return badge ? <Row badge={badge} /> : null;
}

function Row({ badge }: { badge: Badge }) {
  const on = useBadgeOn(badge);
  const [refused, setRefused] = useState(false);
  const [asking, setAsking] = useState(false);
  async function choose(next: boolean) {
    setRefused(false);
    if (!next) return badge.disable();
    setAsking(true);
    const allowed = await badge.enable();
    setAsking(false);
    setRefused(!allowed);
  }
  return (
    <Group>
      <GroupItem
        title="Badge app icon"
        detail={refused ? BADGE_REFUSED : 'Counts chats waiting on you'}
        trailing={<Switch accessibilityLabel="Badge app icon" value={on} disabled={asking} onValueChange={(next) => void choose(next)} />}
      />
    </Group>
  );
}
