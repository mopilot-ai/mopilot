// The shortcut actions the focused composer runs itself: each is a composer command (lib/shortcutFocus.ts) its hooks answer.
import type { dispatchComposerCommand } from '../lib/shortcutFocus';

type Command = Parameters<typeof dispatchComposerCommand>[0];

/** Where a shortcut action goes: the composer command it sends, and what it tells it. */
export const COMPOSER_KEYS: Readonly<Record<string, { name: Command; detail?: unknown }>> = Object.freeze({
  'stash-prompt': { name: 'stash-prompt' },
  'open-stash': { name: 'open-stash' },
  'send-and-next': { name: 'send-and-go', detail: { to: 'next' } },
  'send-and-new': { name: 'send-and-go', detail: { to: 'new' } },
  'effort-picker': { name: 'open-effort-picker' },
  'effort-up': { name: 'step-effort', detail: { delta: 1 } },
  'effort-down': { name: 'step-effort', detail: { delta: -1 } },
});
