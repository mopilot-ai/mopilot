// The outline of a machine file's text: its Outline button and list, and the line a pick marks. The Host has no search or git log for it, so nothing else of code navigation is offered there.

import { useEffect, useState } from 'react';
import { hasSymbols, type Decl } from '../../../lib/codeNav';
import { ignoring } from '../../../lib/ignored';
import { ListTree } from '../../ui/icons';
import { FileNavList } from './FileNav';
import { BADGES, outlined } from './useFileNav';

export function useRemoteOutline(path: string, line: number | undefined, endLine: number | undefined, text: string | null) {
  const [open, setOpen] = useState(false);
  const [decls, setDecls] = useState<Decl[] | null>(null);
  // a picked symbol's line stands in for the cited one until another is cited
  const [picked, setPicked] = useState<{ path: string; cited: number | undefined; line: number } | null>(null);
  const jump = picked?.path === path && picked.cited === line ? picked.line : null;
  const available = text !== null && hasSymbols(path);
  useEffect(() => {
    if (!open || text === null) return;
    let alive = true;
    import('./editor/symbols')
      .then(({ parseFile }) => parseFile(path, text.replace(/\r\n/g, '\n')))
      .then((parsed) => alive && setDecls(outlined(parsed!.decls)))
      .catch(ignoring("read a machine file's symbols"));
    return () => {
      alive = false;
    };
  }, [open, path, text]);
  return {
    line: jump ?? line,
    endLine: jump ? undefined : endLine,
    button: available && (
      <button type="button" className="cp-tool" aria-label="Outline" title="Outline" aria-pressed={open} onClick={() => setOpen((o) => !o)}>
        <ListTree size={14} />
      </button>
    ),
    panel: open && available && decls && (
      <FileNavList
        label="Outline"
        filter="Filter symbols"
        rows={decls.map((d) => ({
          key: `${d.from}`,
          name: d.name,
          badge: BADGES[d.kind],
          depth: d.depth,
          current: d.line === jump,
          onPick: () => {
            setOpen(false);
            setPicked({ path, cited: line, line: d.line });
          },
        }))}
        empty={decls.length ? 'No matching symbols' : 'No symbols in this file'}
        onClose={() => setOpen(false)}
      />
    ),
  };
}
