// A chat's running sub-agents and background commands, read from the computer every few seconds while the chat is open (chat.tasks), only from a computer that says it lists them; nothing is shown that was not just read.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { afterTransition } from '../transition';
import { bad, capabilities, explain, list, num, type Owned, rec, str } from './client';

export type RunningTask = {
  id: string;
  kind: 'agent' | 'command';
  title: string;
  /** on the computer's clock */
  startedAt?: number;
  toolUses?: number;
  latestTool?: string;
  stoppable: boolean;
  /** the latest output of the command asked about */
  output?: string;
};
/** The tasks as last read, and how far the computer's clock is ahead of the phone's. */
export type Tasks = { tasks: RunningTask[]; ahead: number };
const NONE: Tasks = { tasks: [], ahead: 0 };

/** How long after an answer the next read goes: with tasks running, and with none (ms). */
export const tasksPoll = { busy: 4000, idle: 10_000 };

export function readTasks(reply: unknown, now: number): Tasks {
  const answer = rec(reply);
  const at = num(answer?.now);
  if (!answer || at === null || !Array.isArray(answer.tasks)) return bad('the running tasks');
  const tasks = list(answer.tasks).flatMap((value): RunningTask[] => {
    const task = rec(value);
    const id = str(task?.id);
    const title = str(task?.title);
    if (!task || !id || !title || (task.kind !== 'agent' && task.kind !== 'command')) return [];
    const startedAt = num(task.startedAt);
    const toolUses = num(task.toolUses);
    const latestTool = str(task.latestTool);
    const output = str(task.output);
    return [
      {
        id,
        kind: task.kind,
        title,
        ...(startedAt === null ? {} : { startedAt }),
        ...(toolUses === null ? {} : { toolUses }),
        ...(latestTool ? { latestTool } : {}),
        ...(output ? { output } : {}),
        stoppable: task.stoppable === true,
      },
    ];
  });
  return { tasks, ahead: at - now };
}

/** `on`: the chat is followed and its computer is there. `open`: the sheet of the tasks is. `detail`: the task whose page is open, whose output is asked for. */
export function useRunningTasks(request: Owned, chatId: string, on: boolean, open: boolean, detail: string | null) {
  const [read, setRead] = useState<Tasks>(NONE);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  // the computer has said (tasks, none, or that it lists none): until then a screen may show what the chat last had
  const [answered, setAnswered] = useState(false);
  const asked = useRef({ open, detail });
  asked.current = { open, detail };
  const again = useRef<(() => void) | null>(null);
  /** The last read failed while the sheet was open: what the sheet goes on showing goes with it. */
  const unsure = useRef(false);
  /** Whose tasks the last read shows. */
  const whose = useRef({ request, chatId });
  useEffect(() => {
    const same = whose.current.request === request && whose.current.chatId === chatId;
    whose.current = { request, chatId };
    // the open sheet keeps what it says while the computer is away, and until it is read again: a task that runs would be "Ended" there, a list of them empty
    if (!same || !asked.current.open) setRead(NONE);
    setError(null);
    setStopping(null);
    setAnswered(false);
    if (!on) return;
    let live = true;
    let waiting: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // one read at a time: a timer is only ever set while none is out, and a refresh asked for meanwhile waits in `more`
    let out = false;
    let more = false;
    const next = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), ms);
    };
    async function tick() {
      if (AppState.currentState === 'background') return next(tasksPoll.idle);
      out = true;
      let running = 0;
      try {
        const { detail: taskId } = asked.current;
        const reply = await request('chat.tasks', { chatId, ...(taskId ? { taskId } : {}) });
        const answer = readTasks(reply, Date.now());
        running = answer.tasks.length;
        if (live) {
          unsure.current = false;
          setRead(answer);
          setAnswered(true);
        }
      } catch {
        if (live) {
          // a count that could not be read again is not shown; the open sheet keeps it, as above, until it closes
          unsure.current = asked.current.open;
          if (!unsure.current) setRead(NONE);
          setAnswered(true);
        }
      }
      out = false;
      if (!live) return;
      next(more ? 0 : running ? tasksPoll.busy : tasksPoll.idle);
      more = false;
    }
    capabilities(request).then(
      (caps) => {
        // an older computer, or one with the lists off, says nothing: nothing is asked of it
        if (!live) return;
        if (caps.runningTasks !== true) return setAnswered(true);
        // a refresh asked for while a read is out is made right after it, whichever ends first
        again.current = () => {
          if (out) more = true;
          else next(0);
        };
        // the first read waits for the screen to have slid in
        waiting = afterTransition(() => next(0));
      },
      () => undefined,
    );
    return () => {
      live = false;
      again.current = null;
      waiting?.();
      clearTimeout(timer);
    };
  }, [request, chatId, on]);
  // closed before the computer has said it again: the line over the composer is what the chat remembers (`useTaskMemory`), or none after a read that failed
  useEffect(() => {
    if (!open && (unsure.current || !answered)) setRead(NONE);
  }, [open, answered]);
  // a task's page asks for its output at once
  useEffect(() => {
    if (detail) again.current?.();
    setError(null);
  }, [detail]);
  const stop = useCallback(
    async (taskId: string) => {
      setStopping(taskId);
      setError(null);
      try {
        const reply = rec(await request('chat.taskStop', { chatId, taskId }));
        if (reply?.stopped !== true) setError('That task could not be stopped. It may already have ended.');
      } catch (e) {
        setError(explain(e));
      }
      setStopping(null);
      again.current?.();
    },
    [request, chatId],
  );
  return { ...read, answered, error, stopping, stop };
}
