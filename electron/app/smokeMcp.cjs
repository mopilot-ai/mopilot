// The smoke launch's one MCP connection: the packaged app connects to a server of its own on this computer, since the
// MCP SDK loads at the first connection, not at launch, and only a shipped app shows the SDK can load from app.asar.
const http = require('node:http');

/** What the server answers: only what a client asks to connect and list its tools. */
const RESULTS = /** @type {Record<string, (params: any) => object>} */ ({
  initialize: (params) => ({
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'mopilot-smoke', version: '1.0.0' },
  }),
  'tools/list': () => ({ tools: [{ name: 'smoke', inputSchema: { type: 'object' } }] }),
});

/** @type {import('node:http').RequestListener} */
function answer(req, res) {
  // no stream of server messages, and no session to end
  if (req.method !== 'POST') return void res.writeHead(405).end();
  let body = '';
  req.on('data', (d) => {
    body += d;
  });
  req.on('end', () => {
    const { id, method, params } = JSON.parse(body);
    // a notification wants no answer
    if (id === undefined) return void res.writeHead(202).end();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: RESULTS[method](params) }));
  });
}

/** @param {import('node:http').Server} server @param {typeof import('../gateway/client.cjs').connectServer} [connect] */
async function listOnce(server, connect = require('../gateway/client.cjs').connectServer) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  // signing in to a server loads more of the SDK
  require('@modelcontextprotocol/sdk/client/auth.js');
  const client = await connect({ type: 'http', url: `http://127.0.0.1:${port}/`, headers: {} });
  try {
    const { tools } = await client.listTools();
    return tools.length === 1 ? null : `listed ${tools.length} tools`;
  } finally {
    await client.close();
  }
}

/**
 * Connects once and lists the tools. Null when it worked, else why not.
 * @param {{ connect?: typeof import('../gateway/client.cjs').connectServer }} [deps]
 * @returns {Promise<string | null>}
 */
async function smokeMcp({ connect } = {}) {
  const server = http.createServer(answer);
  const problem = await listOnce(server, connect).catch((error) => (error instanceof Error ? error.message : String(error)));
  server.close();
  server.closeAllConnections();
  return problem;
}

module.exports = { smokeMcp };
