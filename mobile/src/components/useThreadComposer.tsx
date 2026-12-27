// The chat composer's props held still while the chat screen draws for something else (#4986): a streamed reply drew the screen on every event, and its handlers and elements are new each time, so the composer drew with it (22-27 times a send on the phone). The handlers here are stable forwarders that read what the screen holds when they are called, so nothing they do is out of date; the pills are made again only when what they show changes.
import { type ComponentProps, useMemo, useRef } from 'react';
import type { PillMemory } from '../remote/lastKnown';
import type { useAttachments } from '../remote/useAttachments';
import { feedbackPlaceholder, type useCards } from '../remote/useCards';
import type { useChatControls } from '../remote/useChatControls';
import type { Picking } from '../remote/usePicking';
import type { Rect } from '../ui/ds/popoverPlace';
import { t } from '../ui/i18n';
import type { ChatComposer } from './ChatComposer';
import { ChatPills } from './ChatPills';

type Inputs = {
  send: (skills: string[]) => boolean;
  cards: ReturnType<typeof useCards>;
  files: ReturnType<typeof useAttachments>;
  settings: ReturnType<typeof useChatControls>;
  /** The camera, the photos and the files of the + menu; null where the app has none, and then there is no +. */
  picking: Picking | null;
  running: boolean;
  busy: boolean;
  switchPending?: boolean;
  stopping: { stopping: boolean; stop: () => void };
  /** What the pills and the + button open. */
  openModel: () => void;
  openPermission: () => void;
  openAdd: (box: Rect) => void;
  /** The pills' words from the chat's last visit, drawn until the Mac names the controls. */
  lastPill?: PillMemory | null;
};

/** What `ChatComposer` is given besides the chat, the draft, the request and the media, which the screen passes itself. */
export type ThreadComposer = Pick<
  ComponentProps<typeof ChatComposer>,
  | 'items'
  | 'retry'
  | 'remove'
  | 'picking'
  | 'guard'
  | 'send'
  | 'stop'
  | 'focusKey'
  | 'autoFocus'
  | 'placeholder'
  | 'label'
  | 'running'
  | 'stopDisabled'
  | 'stopping'
  | 'pills'
  | 'onAttach'
  | 'busy'
>;

export function useThreadComposer(now: Inputs): ThreadComposer {
  const latest = useRef(now);
  latest.current = now;
  const { files, settings, picking, lastPill } = now;
  const calls = useMemo(
    () => ({
      send: (skills: string[]) => latest.current.send(skills),
      // the refusal that comes first is read when the button is tapped: a plan that arrived since the composer last drew still holds the send
      guard: (send: () => void) => () => latest.current.cards.refusingFirst(send)(),
      stop: () => latest.current.stopping.stop(),
      retry: (key: number) => latest.current.files.retry(key),
      remove: (key: number) => latest.current.files.remove(key),
      openModel: () => latest.current.openModel(),
      openPermission: () => latest.current.openPermission(),
      openAdd: (box: Rect) => latest.current.openAdd(box),
    }),
    [],
  );
  const pills = useMemo(
    () => (
      <ChatPills
        controls={settings.controls}
        pendingAgent={settings.pendingAgent}
        openModel={calls.openModel}
        openPermission={calls.openPermission}
        last={lastPill}
      />
    ),
    [settings.controls, settings.pendingAgent, calls, lastPill],
  );
  return {
    items: files.items,
    retry: calls.retry,
    remove: calls.remove,
    picking,
    guard: calls.guard,
    send: calls.send,
    stop: calls.stop,
    // remounted when the plan is sent back, so the field takes focus
    focusKey: now.cards.feedback ?? 'message',
    autoFocus: !!now.cards.feedback,
    // one word at rest, as Claude's; a card that waits for words says what for
    placeholder: now.cards.feedback ? feedbackPlaceholder(now.cards.feedback) : t('composer.message'),
    label: feedbackPlaceholder(now.cards.feedback),
    running: now.running,
    stopDisabled: now.busy,
    stopping: now.stopping.stopping,
    pills,
    onAttach: picking ? calls.openAdd : undefined,
    busy: now.busy || now.switchPending === true,
  };
}
