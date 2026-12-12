// The Claude Code and Codex families a serving Host builds, and the one read of every harness's plan usage across them.
import { createClaudeFamily } from './claudeFamily.mjs';
import { createCodexFamily } from './codexFamily.mjs';
import { createHostPlanUsage } from './planUsage.mjs';

/**
 * @param {Omit<NonNullable<Parameters<typeof createClaudeFamily>[0]>, 'leases'> & {
 *   leases: ReturnType<typeof import('./credentialLease.mjs').createCredentialLeases>,
 *   env: NodeJS.ProcessEnv, signedIn: { get: (id: string) => boolean }, paths: { dataDir: string } }} o
 */
export function createHostFamilies({ env, tools, leases, orgKey, ownRuns, signedIn, paths }) {
  const codex = createCodexFamily({ env, tools, leases, credentials: ownRuns?.chatCredentials });
  const claude = createClaudeFamily({ tools, leases, orgKey, ownRuns });
  return { claude, codex, planUsage: createHostPlanUsage({ claude, codex, leases, signedIn, dataDir: paths.dataDir, env }) };
}
