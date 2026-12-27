// Stepping between a chat's prompts from the keyboard: ⌥↑ and ⌥↓ in the transcript, and the Previous and Next prompt actions.
import { useEffect, type RefObject } from 'react';
import type { NavigationItem } from '../../session/threadNavigation';
import { STEP_PROMPT, type StepPrompt } from '../../lib/promptStep';
import { adjacentMessage, navigationTops } from './navigationVisibility';
import { viewOwnsKey } from './approvalLogic';

export function useMessageSteps({
  threadId,
  items,
  scrollRef,
  inPane,
  onNavigate,
  onStep,
  heading,
}: {
  threadId: string;
  items: NavigationItem[];
  scrollRef: RefObject<HTMLDivElement | null>;
  inPane: boolean;
  onNavigate: (id: string) => void;
  onStep: () => void;
  /** where a scroll still on its way ends */
  heading?: () => string | null;
}) {
  useEffect(() => {
    /** Goes to the prompt before or after the one the view shows or is heading to; false when there is none. */
    const step = (down: boolean) => {
      const scroll = scrollRef.current;
      if (!scroll || !scroll.clientHeight || !items.length) return false;
      const top = scroll.getBoundingClientRect().top + (down ? 24 : 8);
      // pressed again before the scroll got there: the next one from where it is going, not from where it is now
      const coming = heading?.();
      const at = coming ? items.findIndex((item) => item.id === coming) : -1;
      const destination = items[at >= 0 ? at + (down ? 1 : -1) : adjacentMessage(navigationTops(scroll, items), top, down)];
      if (!destination) return false;
      onStep();
      onNavigate(destination.id);
      return true;
    };
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        !['ArrowUp', 'ArrowDown'].includes(event.key)
      )
        return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.popover-layer, [role="dialog"]')) return;
      if (!viewOwnsKey(target, scrollRef.current?.closest('.thread-view') ?? null, inPane)) return;
      if (step(event.key === 'ArrowDown')) event.preventDefault();
    };
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<StepPrompt>).detail;
      if (detail.threadId === threadId) step(detail.down);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener(STEP_PROMPT, onAction);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener(STEP_PROMPT, onAction);
    };
  }, [threadId, items, scrollRef, inPane, onNavigate, onStep, heading]);
}
