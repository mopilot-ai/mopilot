// The one line New chat says under its greeting, from what the Mac has answered so far: waiting, a real cause, or nothing.
import type { MacLink } from '../macLink';
import type { Capabilities, Harness, Options } from '../remote/client';

/** While the computer cannot be reached: whose side is away, and what comes next. */
export function awayLine(mac: Pick<MacLink, 'line' | 'name'>) {
  const why = mac.line ?? `${mac.name} is not connected`;
  return `${why}${why.endsWith('…') ? '' : '.'} You can start this chat once it is back.`;
}

type Where = {
  remote: boolean;
  machine: { name: string; status: string } | null;
  harnesses: Harness[];
};

export function newChatStatus(a: {
  start: { harnesses: Harness[]; projects: unknown[]; caps: Capabilities } | null;
  error: string | null;
  where: Where;
  busy: boolean;
  uploading: boolean;
  harness: string;
  options: Options | null;
  optionsError: string | null;
  permission: string | null;
}): string | null {
  const { start, error, where, busy, uploading, harness, options, optionsError, permission } = a;
  if (!start) return error ? 'Could not load your computer’s options.' : 'Loading options from your computer…';
  if (!start.harnesses.length) return 'No agent is ready on your computer. Set one up there, then try again.';
  // a machine picked before the Mac has said which machines it has: neither offline nor missing an agent is known yet
  if (where.machine && where.remote && !where.harnesses.some((h) => !h.unavailable))
    // an offline machine has no agent to list because it cannot answer, not because none is set up
    return where.machine.status === 'offline' ? `${where.machine.name} is offline.` : `No agent is ready on ${where.machine.name}.`;
  if (busy) return 'Starting…';
  if (uploading) return 'Wait for uploads to finish, or cancel them.';
  if (harness && !options && !optionsError) return 'Loading models…';
  if (options && options.permissions.length > 0 && !permission)
    return 'No permission is open to the phone for this chat. Change it on your Mac.';
  return null;
}
