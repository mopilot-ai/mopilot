// What an update that was staged earlier means for the error an updater shows.

function stageError(updater, error) {
  const artifact = updater.stagedArtifact;
  if (!artifact || (artifact.valid && artifact.channel === updater.channel)) return error;
  if (artifact.rollbackRevoked)
    return (
      (updater.installer
        ? 'A prepared update was superseded by a rollback. Retry the rollback download.'
        : 'A prepared update was superseded by a rollback and may still apply on restart. Retry the rollback download before restarting.') +
      (error ? ` ${error}` : '')
    );
  return (
    `An update from ${artifact.channel !== updater.channel ? 'a previous channel' : 'an earlier check'} was downloaded and may apply on restart. Check the selected channel before restarting.` +
    (error ? ` ${error}` : '')
  );
}

module.exports = { stageError };
