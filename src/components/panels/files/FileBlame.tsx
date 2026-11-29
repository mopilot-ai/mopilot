// The Files pane's blame: who last changed each line, read from git for the file as saved (the editor draws it as a gutter, files/editor/editorBlame.ts).
import { useEffect, useMemo, useState } from 'react';
import { native } from '../../../lib/native';
import { dirname, fileName } from '../../../lib/paths';
import { isWin } from '../../../lib/platform';
import { blameFailure, parseBlame, type BlameLine } from '../../../lib/gitBlame';

/** What blame could read: the lines, or why there are none (not a repository, an untracked file). */
export type Blame = { lines: BlameLine[] } | { error: string };

/** Reads blame for `path` while `enabled`; `version` (a save, a refresh) reads it again. */
export function useBlame(path: string, enabled: boolean, version: unknown): Blame | null {
  const [blame, setBlame] = useState<{ request: object; value: Blame } | null>(null);
  // read again for another file, when turned on, or after a save or refresh
  const request = useMemo(() => ({ path, enabled, version }), [path, enabled, version]);
  useEffect(() => {
    const { path, enabled } = request;
    if (!enabled) return;
    let alive = true;
    native.git.run(dirname(path), ['blame', '--porcelain', '--', fileName(path, isWin)]).then(
      (r) => {
        if (!alive) return;
        setBlame({ request, value: r.ok ? { lines: parseBlame(r.stdout) } : { error: blameFailure(r) } });
      },
      () => alive && setBlame({ request, value: { error: 'Could not read the file’s history' } }),
    );
    return () => {
      alive = false;
    };
  }, [request]);
  // only the answer for this file as it now is: after a save or an agent's write, the old lines would sit against new ones
  return enabled && blame?.request === request ? blame.value : null;
}
