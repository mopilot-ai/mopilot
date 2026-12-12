// The strip above the composer while a chat has sub-agents or background commands running ("2 running · Review · 1:12"), and the sheet it opens: the tasks, one task's page with its time, steps and output, and Stop.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { type RunningTask, useRunningTasks } from '../remote/useRunningTasks';
import type { Owned } from '../remote/client';
import { useNow } from '../remote/useNow';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { BottomSheet } from './BottomSheet';
import { Group, GroupItem, GroupLabel } from './Grouped';
import { Button, ErrorLine } from './ui';

/** "0:07", "1:12", "1:02:09". */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const rest = `${hours ? two(Math.floor(total / 60) % 60) : Math.floor(total / 60)}:${two(total % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
}

const KIND = { agent: 'Sub-agent', command: 'Background command' };

export function RunningTasks({ request, chatId, on }: { request: Owned; chatId: string; on: boolean }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<RunningTask | null>(null);
  const { tasks, ahead, error, stopping, stop } = useRunningTasks(request, chatId, on, open ? (picked?.id ?? null) : null);
  const now = useNow(tasks.length ? 1000 : 60_000);
  const time = (task: RunningTask) => (task.startedAt === undefined ? null : elapsed(now + ahead - task.startedAt));
  // the task's page keeps what it last knew once the task is gone from the list
  const listed = tasks.find((t) => t.id === picked?.id);
  const shown = listed ?? picked;
  const first = tasks[0];
  const line = first && [`${tasks.length} running`, first.title, time(first)].filter(Boolean).join(' · ');
  const close = () => {
    setOpen(false);
    setPicked(null);
  };
  if (!first && !open) return null;
  return (
    <>
      {!!first && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={`Running tasks: ${line}`}
          onPress={() => {
            setPicked(tasks.length === 1 ? first : null);
            setOpen(true);
          }}
          style={{
            minHeight: 36,
            marginHorizontal: 16,
            paddingHorizontal: 14,
            borderRadius: 18,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: theme.sunken,
          }}
        >
          <Text numberOfLines={1} style={{ ...typo.footnote, color: theme.ink, flex: 1 }}>
            {line}
          </Text>
          <Text style={{ ...typo.footnote, color: theme.ink2 }}>›</Text>
        </Tap>
      )}
      <BottomSheet
        open={open}
        title={shown ? shown.title : 'Running tasks'}
        onClose={close}
        onBack={shown && tasks.length > 1 ? () => setPicked(null) : undefined}
      >
        {shown ? (
          <TaskPage
            task={shown}
            running={!!listed}
            time={listed ? time(listed) : null}
            error={error}
            stopping={stopping === shown.id}
            stop={() => void stop(shown.id)}
          />
        ) : tasks.length ? (
          <Group>
            {tasks.map((task) => (
              <GroupItem
                key={task.id}
                title={task.title}
                detail={[KIND[task.kind], time(task)].filter(Boolean).join(' · ')}
                end="chevron"
                onPress={() => setPicked(task)}
              />
            ))}
          </Group>
        ) : (
          <GroupLabel>Nothing is running now.</GroupLabel>
        )}
      </BottomSheet>
    </>
  );
}

function TaskPage({
  task,
  running,
  time,
  error,
  stopping,
  stop,
}: {
  task: RunningTask;
  running: boolean;
  time: string | null;
  error: string | null;
  stopping: boolean;
  stop: () => void;
}) {
  const theme = useTheme();
  const quiet = { ...typo.subhead, color: theme.ink2 };
  return (
    <View style={{ gap: 8, paddingHorizontal: 16, paddingBottom: 16 }}>
      <Text style={quiet}>{[KIND[task.kind], running ? 'Running' : 'Ended', time].filter(Boolean).join(' · ')}</Text>
      {!!task.toolUses && <Text style={quiet}>{task.toolUses === 1 ? '1 step' : `${task.toolUses} steps`}</Text>}
      {!!task.latestTool && <Text style={quiet}>{`Latest: ${task.latestTool}`}</Text>}
      {!!task.output && (
        <Text
          selectable
          style={{
            fontFamily: monoFamily(),
            ...typo.caption,
            color: theme.ink,
            backgroundColor: theme.sunken,
            borderRadius: 12,
            padding: 12,
          }}
        >
          {task.output}
        </Text>
      )}
      <ErrorLine text={error} />
      {running &&
        (task.stoppable ? (
          <Button danger title="Stop" disabled={stopping} onPress={stop} />
        ) : (
          <Text style={quiet}>Stop it on your computer.</Text>
        ))}
    </View>
  );
}
