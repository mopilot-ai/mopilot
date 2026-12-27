// Main's answer on whether MoMo exists for this account (its closed-alpha gate, electron/momo/access.cjs), followed from before the app's code loads (src/launch.ts); the app reads it through src/lib/momo.ts.
import { createLatestLoader } from './latestLoader';
import { native } from './native';

/** `known`: main has answered. Until then nothing is allowed, so nothing of MoMo renders for an account that wasn't invited. */
export type MomoAccess = { allowed: boolean; known: boolean };

let access: MomoAccess = { allowed: false, known: false };
const listeners = new Set<() => void>();
let first: Promise<void> | undefined;

/** Main's newest answer. */
export const momoAccess = () => access;

/** Calls `listener` when the answer changes; returns its removal. */
export const onMomoAccess = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));

function publish(allowed: boolean) {
  if (access.known && allowed === access.allowed) return;
  access = { allowed, known: true };
  for (const l of listeners) l();
}

async function follow() {
  // a window whose bridge has no MoMo (a preload from before it) never shows it
  const momo = native.momo as typeof native.momo | undefined;
  if (!momo) return;
  // a change pushed by main supersedes the first read if that read is still in flight
  const loader = createLatestLoader(
    () => momo.access(),
    publish,
    // main's next change decides
    (error) => console.error('Could not read whether MoMo is available', error),
  );
  momo.onAccess((next) => loader.push(next === true));
  await loader.load();
}

/**
 * Follows main's answer from the first call on: every change after it is heard. Settles once main has answered the first
 * read, or could not.
 */
export const followMomoAccess = () => (first ??= follow());
