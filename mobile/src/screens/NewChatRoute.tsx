// The New chat sheet as the app's stack draws it: the real New chat once the computer is connected and the phone has media, else the waiting page, which becomes New chat by itself when the connection is ready.
import type { ComponentProps } from 'react';
import { clearHandoff, shareDraft } from '../share/handoff';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import type { Media } from '../platform/media';
import { useHardwareBack } from '../useHardwareBack';
import { NewChat } from './NewChat';
import { NewChatWaiting } from './NewChatWaiting';

export function NewChatRoute({
  state,
  runtime,
  media,
  busy,
  error,
  run,
  close,
  pair,
  computers,
  drafts,
  focus,
  sending,
  open,
  created,
}: {
  state: MobileSnapshot;
  runtime: MobileRuntime;
  media?: Media;
  busy: boolean;
  error: string | null;
  /** The app's action runner (busy state, errors for the current account only). */
  run: (fn: () => Promise<void>) => Promise<void>;
  /** Back, or the page giving way to another. */
  close: () => void;
  pair: () => void;
  computers: () => void;
} & Pick<ComponentProps<typeof NewChat>, 'drafts' | 'focus' | 'sending' | 'open' | 'created'>) {
  const waiting = !media || state.phase !== 'online';
  // the sheet is left with Android's back button as with its Back control; the real New chat answers it itself (it closes its own pickers first)
  useHardwareBack(close, waiting);
  if (waiting)
    return (
      <NewChatWaiting
        state={state}
        busy={busy}
        error={error}
        back={() => (clearHandoff(), close())}
        connect={(pairId) => void run(() => runtime.connect(pairId))}
        pair={() => (close(), pair())}
        computers={computers}
      />
    );
  return (
    <NewChat
      key={state.generation}
      {...{ runtime, media, focus, sending, open, created }}
      drafts={shareDraft(state.user?.id) ?? drafts}
      back={() => (clearHandoff(), close())}
    />
  );
}
