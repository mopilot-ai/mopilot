// The running-task strip across visits: what the computer last said of the chat's tasks is kept as it says it (stamped when read, and again when the chat is left), and is what the strip draws until the computer has answered a new visit.
import { useEffect, useRef } from 'react';
import { TASKS_FRESH_MS, type TaskMemory } from './lastKnown';
import type { RunningTask } from './useRunningTasks';

/** The remembered strip that may be drawn now (none once the computer has answered, or when it is older than it can be believed). */
export function useTaskMemory(
  tasks: RunningTask[],
  ahead: number,
  answered: boolean,
  last: TaskMemory | null | undefined,
  learned: ((now: TaskMemory | null) => void) | undefined,
): TaskMemory | null {
  const head = tasks[0];
  const summary: TaskMemory | null = head
    ? { count: tasks.length, title: head.title, ahead, at: 0, ...(head.startedAt === undefined ? {} : { startedAt: head.startedAt }) }
    : null;
  const latest = useRef({ answered, summary, learned });
  latest.current = { answered, summary, learned };
  const count = summary?.count;
  const title = summary?.title;
  const startedAt = summary?.startedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a poll that finds the same strip changes nothing, so the memory is not rewritten for it
  useEffect(() => {
    if (answered) learned?.(summary && { ...summary, at: Date.now() });
  }, [answered, count, title, startedAt]);
  useEffect(
    () => () => {
      const { answered: said, summary: seen, learned: keep } = latest.current;
      if (said && seen) keep?.({ ...seen, at: Date.now() });
    },
    [],
  );
  return !answered && last && Date.now() - last.at < TASKS_FRESH_MS ? last : null;
}
