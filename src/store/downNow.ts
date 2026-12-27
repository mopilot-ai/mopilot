// Whether each harness can take a message now: the part of store/harnessDown.ts a sidebar row can ask without loading the connection.
import type { HarnessFamily } from '../harness/family';

const never = () => false;
export const DOWN_NOW: Record<HarnessFamily, (s: { conn?: string }) => boolean> = {
  codex: (s) => s.conn === 'error',
  claude: never,
  acp: never,
  terminal: never,
};
