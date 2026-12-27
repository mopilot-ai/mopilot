// Snooze from the window: ask main to snooze or bring back a chat (main keeps the time and wakes the chat, electron/session/chatSnooze.cjs), say so with an Undo, and hold which chat the custom-time picker is open for.
import { create } from 'zustand';
import { native } from '../lib/native';
import { toast, toastFailure } from '../store/core';

/** The chat the "Pick a time" dialog is open for, or null. */
export const useSnoozePicker = create<{ chatId: string | null }>(() => ({ chatId: null }));
export const pickSnoozeTime = (chatId: string | null) => useSnoozePicker.setState({ chatId });

const REFUSED = {
  time: 'Pick a time that is still ahead',
  gone: "This chat can't be snoozed",
  waiting: 'This chat is waiting for you',
} as const;

/** When a snooze ends, as a person says it: a time today, "Tomorrow 9:00 AM", or a date. */
export function snoozeWhen(until: number, now = Date.now()): string {
  const at = new Date(until);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(new Date(now))) / 86_400_000);
  if (days <= 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

/** Snooze a chat until a time; says when it comes back, with Undo, or why it was refused. */
export async function snoozeChat(chatId: string, until: number): Promise<boolean> {
  try {
    const r = await native.snooze.set(chatId, until);
    if (!r.ok) {
      toast(REFUSED[r.reason], 'error');
      return false;
    }
    toast(`Snoozed until ${snoozeWhen(until)}`, 'info', { action: { label: 'Undo', run: () => void bringBack(chatId) } });
    return true;
  } catch (error) {
    toastFailure("Couldn't snooze the chat")(error);
    return false;
  }
}

/** Bring a snoozed chat back to the lists now. */
export function bringBack(chatId: string): Promise<boolean | void> {
  return native.snooze.clear(chatId).catch(toastFailure("Couldn't bring the chat back"));
}
