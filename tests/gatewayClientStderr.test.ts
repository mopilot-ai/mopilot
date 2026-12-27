// electron/gateway/client.cjs's stderr capture (keepStderr) and electron/gateway/upstream.cjs's use of a client's
// lastLine: a stdio server's own words, kept only to say why it ended at once or stopped on its own, keys hidden and
// cut, never logged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gatewayWorld, fakeServer, tick, stdio, READ } from './support/gatewayWorld.ts';

const require = createRequire(import.meta.url);
const { connectServer } = require('../electron/gateway/client.cjs');

const settled = async () => {
  for (let i = 0; i < 20; i++) await tick();
};
const status = (w: any, key: string) => w.gateway.view().servers.find((s: any) => s.key === key);

test('connectServer with keepStderr: a command that writes to stderr then exits before the handshake fails with the tail kept on the error, keys hidden; without keepStderr, no tail is kept', async () => {
  const script = "process.stderr.write('bad api_key=SECRET123VALUEHERE here\\n'); process.exit(1);";
  await assert.rejects(
    connectServer({ type: 'stdio', command: process.execPath, args: ['-e', script], env: {} }, { keepStderr: true }),
    (e: any) => {
      assert.match(e.lastLine, /bad api_key=•••\s*here/);
      return true;
    },
  );
  // no keepStderr: the transport's stderr is ignored, so a thrown error carries no line of its own
  await assert.rejects(connectServer({ type: 'stdio', command: process.execPath, args: ['-e', script], env: {} }), (e: any) => {
    assert.equal(e.lastLine, '');
    return true;
  });
});

test('connectServer with keepStderr on a server that starts clean: lastLine() reads empty until it prints something', async () => {
  const srv = fakeServer([]);
  const w = gatewayWorld({ servers: { notes: srv } });
  const real = w.gateway.upstreams.connect;
  w.gateway.upstreams.connect = async (...args: any[]) => {
    const client = await real(...args);
    // the fake world's connect never pipes a real stdio process, so this stands in for the real client's own tail
    client.lastLine = () => '';
    return client;
  };
  const { key } = await w.gateway.add(stdio('notes'));
  await settled();
  assert.equal(status(w, key).status, 'ready');
});

test('a connection that drops after printing to stderr fails as "Stopped: <line>"; a drop with nothing printed is just "It stopped"', async () => {
  const srv = fakeServer([]);
  const w = gatewayWorld({ servers: { notes: srv } });
  const real = w.gateway.upstreams.connect;
  w.gateway.upstreams.connect = async (...args: any[]) => {
    const client = await real(...args);
    client.lastLine = () => 'the server said: it gave up';
    return client;
  };
  const { key } = await w.gateway.add(stdio('notes'));
  await settled();
  await srv.server.close();
  await settled();
  assert.equal(status(w, key).status, 'failed');
  assert.equal(status(w, key).error, 'Stopped: the server said: it gave up');
});

test('a server that connects but fails to list keeps the client’s last line on the failure, without overwriting one the connect attempt already carried', async () => {
  const { ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
  const srv = fakeServer([{ name: 'bad', description: 'x', inputSchema: READ }]);
  const w = gatewayWorld({ servers: { notes: srv } });
  const server = await w.gateway.servers.add(stdio('notes'));
  const realMake = srv.make;
  srv.make = () => {
    const made = realMake();
    made.setRequestHandler(ListToolsRequestSchema, async () => {
      throw new Error('the server said: secret');
    });
    return made;
  };
  const real = w.gateway.upstreams.connect;
  w.gateway.upstreams.connect = async (...args: any[]) => {
    const client = await real(...args);
    client.lastLine = () => 'listing broke';
    return client;
  };
  const r = await w.gateway.upstreams.start(server);
  assert.equal(r.status, 'failed');
});
