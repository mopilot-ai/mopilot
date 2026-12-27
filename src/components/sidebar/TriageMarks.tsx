// The small marks that say where a chat or a project stands beyond its dot: Limited with the time left, Back after a snooze, and what a collapsed project heading hides.
import { useStore } from '../../store/core';
import { limitedWords, snoozeOf, type WakeReason } from '../../../shared/snooze.mjs';
import { useLimitClock } from '../../lib/limitClock';
import { snoozeWhen } from '../../session/snoozeActions';
import type { Urgency } from '../../session/urgency';
import { Tooltip } from '../ui/Popover';
import { CircleAlert } from '../ui/icons';
import { RowDot } from './ThreadIndicators';

/** Why a snoozed chat came back, as its tooltip says it. */
export const BACK_WORDS: Record<WakeReason, string> = {
  time: 'Back: snooze ended',
  approval: 'Back: needs approval',
  question: 'Back: asked a question',
  failed: 'Back: failed',
};

/** Limited, with the time left once known; null when the chat's usage limit does not apply now. @param raw a chat's stored limit */
export function limitedChip(raw: unknown, now: number) {
  const words = limitedWords(raw, now);
  if (!words) return null;
  return {
    text: words.left ? `${words.label} · ${words.left}` : words.label,
    tip: words.left ? `Usage limit · back in ${words.left}` : 'Usage limit reached',
  };
}

/** The row's Limited mark: a chat stopped by a usage limit says so instead of showing an error. */
export function ThreadLimitedMark({ threadId }: { threadId: string }) {
  const limit = useStore((s) => s.chatLimited?.[threadId]);
  useLimitClock(!!limit);
  const chip = limitedChip(limit, Date.now());
  if (!chip) return null;
  return (
    <Tooltip label={chip.tip}>
      <span className="side-row-limited" aria-label={chip.tip}>
        {chip.text}
      </span>
    </Tooltip>
  );
}

/** The row's Back mark: the chat came back from a snooze and has not been opened since. */
export function ThreadBackMark({ threadId }: { threadId: string }) {
  const back = useStore((s) => snoozeOf(s.chatSnooze?.[threadId])?.back);
  if (!back) return null;
  return (
    <Tooltip label={BACK_WORDS[back as WakeReason]}>
      <span className="side-row-back" aria-label={BACK_WORDS[back as WakeReason]}>
        Back
      </span>
    </Tooltip>
  );
}

/** The row's snooze time, in the Snoozed section: when the chat comes back. */
export function ThreadSnoozedMark({ threadId }: { threadId: string }) {
  const until = useStore((s) => snoozeOf(s.chatSnooze?.[threadId])?.until ?? null);
  if (until === null) return null;
  return <span className="snoozed-until">{snoozeWhen(until)}</span>;
}

/** A collapsed project heading's mark for the most urgent state of the chats it hides. */
export function ProjectUrgencyMark({ urgency }: { urgency: Urgency | null }) {
  if (!urgency) return null;
  const mark =
    urgency === 'needs' ? (
      <RowDot status="waiting" label="Needs you" />
    ) : urgency === 'failed' ? (
      <CircleAlert size={14} role="img" aria-label="Failed" />
    ) : urgency === 'working' ? (
      <RowDot status="working" label="Working" />
    ) : (
      <RowDot status="unread" label="Unread" />
    );
  return <span className={`project-urgency${urgency === 'failed' ? ' error' : ''}`}>{mark}</span>;
}
