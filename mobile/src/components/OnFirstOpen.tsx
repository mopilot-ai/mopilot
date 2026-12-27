// Builds what is drawn closed (a sheet, a picker) when it is first opened and not with the screen: the commit that answers a tap stays light. Once built it stays, so closing keeps its motion, its focus and its back handling.
import { type ReactNode, useRef } from 'react';

export function OnFirstOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const seen = useRef(false);
  if (open) seen.current = true;
  return seen.current ? <>{children}</> : null;
}
