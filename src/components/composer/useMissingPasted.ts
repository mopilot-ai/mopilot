// The pasted-text chips in a composer whose file is gone, looked up when the chips change.
import { useEffect, useState } from 'react';
import { missingPaths, pastedTextChips } from '../../lib/pastedTextFiles';
import type { Attachment } from '../../store/types';

const NONE = new Set<string>();

/** The paths of the chips whose file is missing. */
export function useMissingPasted(attachments: Attachment[]): Set<string> {
  const [gone, setGone] = useState(NONE);
  // a stable key: the lookup runs when the chips change, not on every render
  const key = JSON.stringify(pastedTextChips(attachments).map((a) => a.path));
  useEffect(() => {
    const paths: string[] = JSON.parse(key);
    let current = true;
    void missingPaths(paths).then((missing) => current && setGone(missing.size ? missing : NONE));
    return () => {
      current = false;
    };
  }, [key]);
  return gone;
}
