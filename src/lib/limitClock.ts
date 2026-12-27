// The one clock of the usage-limit marks: once a minute, only while a component on screen shows a chat with a stored limit, so "Limited · 45 min" counts down and goes when the limit has passed.
import { useSyncExternalStore } from 'react';
import { visiblePoll } from './visiblePoll';

const EVERY_MS = 60_000;
const subscribe = (listener: () => void) => visiblePoll('limit-clock', EVERY_MS, listener);
const still = () => () => undefined;
const minute = () => Math.floor(Date.now() / EVERY_MS);
const none = () => 0;

/** Renders the caller again each minute while `limited`: it has a stored limit whose words change with the time. */
export function useLimitClock(limited: boolean): void {
  useSyncExternalStore(limited ? subscribe : still, limited ? minute : none);
}
