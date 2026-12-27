// window.native.chats: the chat store and the data migration (electron/app/ipc/chats.cjs, chatMove.cjs).
const { invoke, on, send } = require('./spec.cjs');

module.exports = {
  snapshot: invoke('chats:snapshot'),
  delete: invoke('chats:delete', 1),
  deletions: invoke('chats:deletions'),
  rename: invoke('chats:rename', 2),
  writeTitle: invoke('chats:writeTitle', 2),
  movePreview: invoke('chats:movePreview', 1),
  move: invoke('chats:move', 2),
  forkMoved: invoke('chats:forkMoved', 4),
  command: send('chats:command', 2),
  onDeleted: on('chats:deleted'),
  patchMeta: invoke('chats:patchMeta', 2),
  setSegments: invoke('chats:setSegments', 2),
  handoffTexts: invoke('chats:handoffTexts', 1),
  onChanged: on('chats:changed'),
  onReset: on('chats:reset'),
  migration: invoke('migration:status'),
  retryMigration: invoke('migration:retry'),
  migrationReport: invoke('migration:report'),
  restoreMigration: invoke('migration:restore'),
};
