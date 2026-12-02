// Whether a chat's ACP session may open in its folder: a chat kept apart (MoMo's) reaches no instructions file, and a harness whose quirks name a folder it cannot work in (folderProblem) is refused with that reason before its session opens.
const { assertNoInstructions } = require('../instructionFiles.cjs');

/**
 * Throws the reason a session can't open in `cwd`.
 * @param {{ folderProblem?: (cwd: string) => string | null } | null | undefined} quirks the harness's quirks
 * @param {string} cwd the chat's folder
 * @param {boolean} isolated whether the chat is kept apart from the coding side
 */
function assertSessionFolder(quirks, cwd, isolated) {
  if (isolated) assertNoInstructions(cwd);
  const problem = quirks?.folderProblem?.(cwd);
  if (problem) throw new Error(problem);
}

module.exports = { assertSessionFolder };
