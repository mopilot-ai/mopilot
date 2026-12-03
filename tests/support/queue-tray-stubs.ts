// What the queue tray's row tests stand in for: the SSH terminal a refusal's fix would open, and the tray's reorder,
// pause and steer reads (tests/queueControlsUI.test.ts covers those), so here the queue is one that steers.
import { mockSource } from './stubs.ts';

mockSource('src/components/pages/settings/Connections.tsx', {
  openSshTerminal: () => {
    throw new Error('The queue renderer must not open a terminal.');
  },
});
mockSource('src/components/composer/queueControls.ts', {
  useQueueSteers: () => true,
  useQueueIsLocal: () => false,
  useQueueMove: () => null,
  setQueuePause: () => {},
});
