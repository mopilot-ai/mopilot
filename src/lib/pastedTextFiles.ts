// Which pasted-text chips have lost their file: a draft may wait days, and a message must never carry a path that is gone.
import { pastedTextLabel } from '../../shared/pastedText.mjs';
import { noteIgnored } from './ignored';
import { native } from './native';
import type { Attachment } from '../store/types';

/** The pasted-text chips among the attachments. */
export const pastedTextChips = (attachments: Attachment[]) => attachments.filter((a) => pastedTextLabel(a) !== null);

/** Whether a pasted-text chip among the attachments has lost its file (a message with one is never sent). False at once, with nothing to wait for, when there is none. */
export function pastedTextGone(attachments: Attachment[]): false | Promise<boolean> {
  const chips = pastedTextChips(attachments);
  return chips.length > 0 && missingPaths(chips.map((a) => a.path)).then((gone) => gone.size > 0);
}

/** The paths among these whose file is no longer there; one that can't be looked up is taken as there (the send fails on its own then). */
export async function missingPaths(paths: string[]): Promise<Set<string>> {
  const gone = new Set<string>();
  await Promise.all(
    paths.map(async (path) => {
      const there = await native.fs.exists(path).catch((error: unknown) => (noteIgnored('look for a pasted text file', error), true));
      if (!there) gone.add(path);
    }),
  );
  return gone;
}
