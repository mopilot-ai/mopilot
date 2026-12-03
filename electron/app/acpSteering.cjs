// The steering callbacks createChatSessions hands to AcpTurns: a harness's own ACP extension and the request to its host.
const { parseKind } = require('../../shared/harnessKind.mjs');

/**
 * @param {{ describe: (id: string | null | undefined) => { steering?: boolean } | null }} acpQuirks
 * @param {{ steer: (key: string, blocks: any[], user?: any) => Promise<any> }} acpHost
 */
function acpSteering(acpQuirks, acpHost) {
  return {
    steers: (kind) => !!acpQuirks.describe(parseKind(kind)?.basic)?.steering,
    steerTo: (key, blocks, user) => acpHost.steer(key, blocks, user),
  };
}

module.exports = { acpSteering };
