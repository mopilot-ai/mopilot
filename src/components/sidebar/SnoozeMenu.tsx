// A chat menu's snooze items: Snooze with the times main accepts (1 hour, this evening, tomorrow morning, until usage resets while the chat is limited, a chosen time), or Bring back for a chat already snoozed or back.
import type { ReactNode } from 'react';
import { MenuItem, MenuSeparator, SubMenu } from '../ui/Popover';
import { useStore } from '../../store/core';
import { snoozeChoices, snoozeOf } from '../../../shared/snooze.mjs';
import { bringBack, pickSnoozeTime, snoozeChat } from '../../session/snoozeActions';

/** `children`: what else the Snooze submenu holds (the chat's mute, as the chat menu has no room of its own). */
export function SnoozeMenuItems({ threadId, children }: { threadId: string; children: ReactNode }) {
  const snooze = useStore((s) => s.chatSnooze?.[threadId]);
  const resetsAt = useStore((s) => s.chatLimited?.[threadId]?.resetsAt ?? null);
  // a snoozed chat still wants what else the submenu holds, so Bring back stands in it
  if (snoozeOf(snooze))
    return (
      <SubMenu label="Snooze">
        <MenuItem onSelect={() => void bringBack(threadId)}>Bring back</MenuItem>
        <MenuSeparator />
        {children}
      </SubMenu>
    );
  return (
    <SubMenu label="Snooze">
      {snoozeChoices(Date.now(), resetsAt).map((choice) => (
        <MenuItem key={choice.id} onSelect={() => void snoozeChat(threadId, choice.until)}>
          {choice.label}
        </MenuItem>
      ))}
      <MenuItem onSelect={() => pickSnoozeTime(threadId)}>Pick a time…</MenuItem>
      <MenuSeparator />
      {children}
    </SubMenu>
  );
}
