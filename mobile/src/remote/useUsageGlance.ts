// The usage ring's reading for one open screen (usageGlance.ts): read when the screen shows (after a push has ended), on a pace, and anew when what it reads about changes; nothing read for another computer, chat, agent, model or login stays up.
import { useEffect, useState } from 'react';
import { afterTransition } from '../transition';
import type { Owned } from './client';
import { glanceReader, type GlanceTarget, type UsageGlance } from './usageGlance';

/** `answered`: the computer has said for this target (a null glance is its answer: no ring); before that a screen may show what the chat last showed. */
export type UsageRead = { glance: UsageGlance | null; answered: boolean };
const NOT_ANSWERED: UsageRead = { glance: null, answered: false };

/** `identity` is whatever else says whose plan the target spends (a chat's agent, model and login). */
export function useUsageRead(request: Owned, online: boolean, target: GlanceTarget, identity = ''): UsageRead {
  const { chatId, harness, model } = target;
  const key = JSON.stringify([chatId ?? null, harness ?? null, model ?? null, identity]);
  const [read, setRead] = useState<{ request: Owned; key: string; glance: UsageGlance | null } | null>(null);
  useEffect(() => {
    if (!online) {
      setRead(null);
      return;
    }
    const asked = { ...(chatId ? { chatId } : {}), ...(harness ? { harness } : {}), ...(model ? { model } : {}) };
    let stop: (() => void) | undefined;
    // the first read waits for the screen to have slid in: its answer would draw during the push
    const cancel = afterTransition(() => {
      // a read that says what is already shown draws nothing: the home is not redrawn for it (#4986)
      stop = glanceReader(request, asked, (glance) =>
        setRead((old) =>
          old && old.request === request && old.key === key && JSON.stringify(old.glance) === JSON.stringify(glance)
            ? old
            : { request, key, glance },
        ),
      );
    });
    return () => {
      cancel();
      stop?.();
    };
  }, [request, online, key, chatId, harness, model]);
  return online && read?.request === request && read.key === key ? { glance: read.glance, answered: true } : NOT_ANSWERED;
}
