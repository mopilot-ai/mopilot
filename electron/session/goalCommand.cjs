// A goal queued on Codex (opts.goal, which only Codex's startGoal reads) going to a harness without native goals: that harness's own /goal command, with the provenance it was queued with (#2249).
const { asGoalCommand } = require('./contract/inputGuard.cjs');

module.exports = { asGoalCommand };
