// Types of ./chatAcpView.mjs.
import type { AcpSessionState } from '../model/harness';
export type ChatAcp = Pick<AcpSessionState, 'modes' | 'configOptions'>;
export function chatAcpOf(value: unknown): ChatAcp | null;
export function configPlanOf(acp: unknown): { configId: string; on: boolean } | null;
export function planExitOf(
  acp: unknown,
  permissionModes: Record<string, string> | null | undefined,
  before: string | null | undefined,
): string | null;
