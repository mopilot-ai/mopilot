// The line above the composer while a chat has sub-agents or background commands running ("2 running"), and the sheet it opens: each with its time and a stop, and a page with its steps and latest output.
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type { Owned } from '../remote/client';
import type { TaskMemory } from '../remote/lastKnown';
import { useNow } from '../remote/useNow';
import { type RunningTask, useRunningTasks } from '../remote/useRunningTasks';
import { useTaskMemory } from '../remote/useTaskMemory';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { radii, size, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { BottomSheet } from './BottomSheet';
import { CodeBlock } from './CodeBlock';
import { Group } from './Grouped';
import { Icon } from './Icon';
import { ErrorLine } from './ui';

/** "0:07", "1:12", "1:02:09". */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const rest = `${hours ? two(Math.floor(total / 60) % 60) : Math.floor(total / 60)}:${two(total % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
}

const KIND = { agent: 'transcript.subAgent', command: 'transcript.command' } as const;

export function RunningTasks({
  request,
  chatId,
  on,
  last,
  learned,
}: {
  request: Owned;
  chatId: string;
  on: boolean;
  /** The line as the chat last had it: drawn until the computer answers, so it does not appear a moment after the screen. */
  last?: TaskMemory | null;
  /** What the computer said, for the next visit (null: no tasks). */
  learned?: (now: TaskMemory | null) => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<RunningTask | null>(null);
  const { tasks, ahead, answered, error, stopping, stop } = useRunningTasks(request, chatId, on, open, open ? (picked?.id ?? null) : null);
  const before = useTaskMemory(tasks, ahead, answered, last, learned);
  // the task's page keeps what it last knew once the task is gone from the list
  const listed = tasks.find((task) => task.id === picked?.id);
  const shown = listed ?? picked;
  const count = tasks.length || before?.count || 0;
  const line = t('transcript.running', { count });
  const close = () => {
    setOpen(false);
    setPicked(null);
  };
  if (!count && !open) return null;
  return (
    <>
      {count > 0 && (
        <View style={{ flexDirection: 'row', paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }}>
          <Tap
            accessibilityRole="button"
            accessibilityLabel={line}
            // what is remembered opens nothing: its tasks are not read yet
            onPress={tasks.length ? () => setOpen(true) : undefined}
            hitSlop={12}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text style={{ ...typo.subhead, color: theme.ink2 }}>{line}</Text>
            <Icon name="chevron.right" glyph="›" size={11} color={theme.ink2} />
          </Tap>
        </View>
      )}
      <BottomSheet
        open={open}
        title={shown ? shown.title : line}
        onClose={close}
        onBack={shown && tasks.length ? () => setPicked(null) : undefined}
      >
        {shown ? (
          <TaskPage
            task={shown}
            running={!!listed}
            ahead={ahead}
            error={error}
            stopping={stopping === shown.id}
            away={!on}
            stop={() => void stop(shown.id)}
          />
        ) : (
          <>
            {tasks.length > 0 && (
              <Group>
                {tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    ahead={ahead}
                    stopping={stopping === task.id}
                    away={!on}
                    stop={() => void stop(task.id)}
                    open={() => setPicked(task)}
                  />
                ))}
              </Group>
            )}
            <ErrorLine text={error} />
            <Text style={{ ...typo.footnote, color: theme.ink2, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }}>
              {tasks.length ? t('transcript.stopsOnly') : t('transcript.noneRunning')}
            </Text>
          </>
        )}
      </BottomSheet>
    </>
  );
}

/** What is known of a task in one line: "Command · 1:12 · 4 steps". Its seconds run here, so that only this line is drawn again. */
function useFacts(task: RunningTask, ahead: number, state?: string): string {
  const { t } = useTranslation();
  const now = useNow(1000);
  return [
    t(KIND[task.kind]),
    state,
    task.startedAt === undefined || state ? null : elapsed(now + ahead - task.startedAt),
    task.toolUses ? t('transcript.steps', { count: task.toolUses }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** `away`: its computer cannot be told now, so the button is off. */
function StopDisc({ title, stopping, away, stop }: { title: string; stopping: boolean; away: boolean; stop: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const off = stopping || away;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={t('transcript.stopTask', { name: title })}
      accessibilityState={{ disabled: off, busy: stopping }}
      disabled={off}
      onPress={stop}
      style={{
        width: size.disc,
        height: size.disc,
        borderRadius: radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.fill,
      }}
    >
      {stopping ? (
        <ActivityIndicator size="small" color={theme.ink2} />
      ) : (
        <Icon name="stop.fill" glyph="■" size={14} color={away ? theme.ink3 : theme.ink} />
      )}
    </Tap>
  );
}

function TaskRow({
  task,
  ahead,
  stopping,
  away,
  stop,
  open,
}: {
  task: RunningTask;
  ahead: number;
  stopping: boolean;
  away: boolean;
  stop: () => void;
  open: () => void;
}) {
  const theme = useTheme();
  const facts = useFacts(task, ahead);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, paddingRight: spacing.md }}>
      <Tap
        feel="row"
        accessibilityRole="button"
        accessibilityLabel={`${task.title}, ${facts}`}
        onPress={open}
        style={{ flex: 1, minHeight: 64, justifyContent: 'center', paddingLeft: spacing.lg, paddingVertical: spacing.sm }}
      >
        <Text numberOfLines={1} style={{ ...typo.body, color: theme.ink }}>
          {task.title}
        </Text>
        <Text numberOfLines={1} style={{ ...typo.footnote, color: theme.ink2, fontVariant: ['tabular-nums'] }}>
          {facts}
        </Text>
      </Tap>
      {task.stoppable && <StopDisc title={task.title} {...{ stopping, away, stop }} />}
    </View>
  );
}

function TaskPage({
  task,
  running,
  ahead,
  error,
  stopping,
  away,
  stop,
}: {
  task: RunningTask;
  running: boolean;
  ahead: number;
  error: string | null;
  stopping: boolean;
  away: boolean;
  stop: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const facts = useFacts(task, ahead, running ? undefined : t('transcript.ended'));
  const quiet = { ...typo.subhead, color: theme.ink2 };
  return (
    <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ ...quiet, fontVariant: ['tabular-nums'] }}>{facts}</Text>
          {!!task.latestTool && <Text style={quiet}>{t('transcript.latest', { name: task.latestTool })}</Text>}
          {running && !task.stoppable && <Text style={quiet}>{t('transcript.stopThere')}</Text>}
        </View>
        {running && task.stoppable && <StopDisc title={task.title} {...{ stopping, away, stop }} />}
      </View>
      <ErrorLine text={error} />
      {!!task.output && <CodeBlock code={task.output} selectable />}
    </View>
  );
}
