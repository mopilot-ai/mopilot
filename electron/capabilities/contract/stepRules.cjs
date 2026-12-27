// How a tool runs a call it makes inside itself (a batch's step, a script's page JavaScript). Those calls never reach the registry, so a rule that goes by a tool's name would see only the outer one: each step is held to the rules of the name it has as a call of its own.
const { ToolError } = require('./registry.cjs');

/**
 * Main's limits on one call, never in a model's arguments.
 * @typedef {{ lookOnly?: { origins: string[] } | null, refuses?: ((tool: string) => string | null) | null }} CallLimits
 *   lookOnly: a routine's replay (../routines/routineReplay.cjs); a tool that can act refuses to
 *   refuses: why the caller may not use a tool, or null when it may (a paired device's allowlist, electron/computerAccess/host.cjs)
 */
/** @typedef {(tool: string, args: any, run: () => any) => any} OnStep runs one step (MoMo's trust gate): answers what `run` returned, or throws to refuse it */
/**
 * @typedef {(call: { chatId: string, segmentId: string, tool: string, policy: string, args: any, signal: AbortSignal },
 *            run: (onStep?: OnStep) => any) => Promise<any>} ChatGate runs one call of a chat kept apart: `run` asks the user's approval (an act the
 *            tool doesn't authorize itself), then runs the handler, which runs the calls it makes inside itself through `onStep` (Registry.setChatGate)
 */

/**
 * Runs a step as a call of its own would run: refused, before anything happens, when the caller could not make that call, and through the
 * chat's gate.
 * @param {{ refuses?: CallLimits['refuses'], onStep?: OnStep }} ctx the outer call's context, as its handler got it
 * @param {string} tool the step's registry name
 * @param {any} args
 * @param {() => any} run
 */
async function runStep(ctx, tool, args, run) {
  const why = ctx.refuses?.(tool);
  if (why) throw new ToolError(why, 'not_allowed');
  return ctx.onStep ? ctx.onStep(tool, args, run) : run();
}

module.exports = { runStep };
