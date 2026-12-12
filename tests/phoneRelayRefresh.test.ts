// The relay token renewal: a socket that closes under it is left to the close handler; any other failure ends the connection.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createRelayRefresh } from '../mobile/src/relayRefresh.ts';

const turns = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('a renewal cut off by a closing socket loses nothing; another failure is reported', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const lost: string[] = [];
    let failure = 'relay disconnected';
    const refresh = createRelayRefresh({
      token: async () => 't',
      authenticate: () => Promise.reject(new Error(failure)),
      expiresAt: () => 0,
      generation: () => 1,
      lost: (error) => void lost.push((error as Error).message),
    });
    refresh.schedule(1);
    mock.timers.tick(1000);
    await turns();
    assert.deepEqual(lost, []);
    failure = 'relay: forbidden';
    refresh.schedule(1);
    mock.timers.tick(1000);
    await turns();
    assert.deepEqual(lost, ['relay: forbidden']);
    refresh.stop();
  } finally {
    mock.timers.reset();
  }
});
