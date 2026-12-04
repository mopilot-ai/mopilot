// The chat keys ACP sessions use: `acp:<harness>:<id>`.
const parseKey = (key) => {
  const m = /^acp:([^:]+):(.+)$/.exec(String(key ?? ''));
  return m ? { harness: m[1], id: m[2] } : null;
};
const keyOf = (harness, id) => `acp:${harness}:${id}`;

module.exports = { parseKey, keyOf };
