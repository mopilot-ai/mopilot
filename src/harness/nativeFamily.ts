// The first-party family (Claude Code or Codex) of a harness kind, or null for any other agent, so a page asks one place instead of naming agents.
import { parseKind } from '../../shared/harnessKind.mjs';
import type { HarnessId } from './types';

export function nativeFamily(kind: string): HarnessId | null {
  const family = parseKind(kind)?.family;
  return family === 'claude' || family === 'codex' ? family : null;
}
