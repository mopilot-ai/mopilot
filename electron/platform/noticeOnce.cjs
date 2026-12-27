// Tells a task's failure once while it stays the same: a check that times out or a folder that is gone, every few minutes, sends one notice, not one per run. The next notice comes after a run started or was skipped, or when the reason changes; every failure still stands in the task's history.

function createNoticeOnce() {
  /** task id -> the reason of the failure already told @type {Map<string, string>} */
  const told = new Map();
  return {
    /** Whether a run's outcome is told now: a failure only when its reason is not the one just told; a start ends the streak. @param {string} taskId @param {string} [error] */
    shouldTell(taskId, error) {
      const id = String(taskId);
      if (!error) {
        told.delete(id);
        return true;
      }
      if (told.get(id) === error) return false;
      told.set(id, error);
      return true;
    },
    /** A run was skipped: the next failure is told again. @param {string} taskId */
    skipped(taskId) {
      told.delete(String(taskId));
    },
  };
}

module.exports = { createNoticeOnce };
