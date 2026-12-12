// The usage ring's reading for one open screen (usageGlance.ts): read when the screen shows, on a pace, and anew when what it reads about changes; nothing read for another computer, chat, agent, model or login stays up.
import { useEffect, useState } from 'react';
import type { Owned } from './client';
import { glanceReader, type GlanceTarget, type UsageGlance } from './usageGlance';

/** `identity` is whatever else says whose plan the target spends (a chat's agent, model and login). */
export function useUsageGlance(request: Owned, online: boolean, target: GlanceTarget, identity = ''): UsageGlance | null {
  const { chatId, harness, model } = target;
  const key = JSON.stringify([chatId ?? null, harness ?? null, model ?? null, identity]);
  const [read, setRead] = useState<{ request: Owned; key: string; glance: UsageGlance | null } | null>(null);
  useEffect(() => {
    if (!online) {
      setRead(null);
      return;
    }
    const asked = { ...(chatId ? { chatId } : {}), ...(harness ? { harness } : {}), ...(model ? { model } : {}) };
    // a read that says what is already shown draws nothing: the home is not redrawn for it (#4986)
    return glanceReader(request, asked, (glance) =>
      setRead((old) =>
        old && old.request === request && old.key === key && JSON.stringify(old.glance) === JSON.stringify(glance)
          ? old
          : { request, key, glance },
      ),
    );
  }, [request, online, key, chatId, harness, model]);
  return online && read?.request === request && read.key === key ? read.glance : null;
}
