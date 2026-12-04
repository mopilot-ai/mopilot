// What a chat on `opencode serve` offers, as `opencode acp` offers it: its model, effort and mode config options and its
// commands, read from the server for the chat's folder. And a prompt's blocks as `serve` takes a prompt.
const { clock } = require('../../../platform/ports/clock.cjs');

const WARM_TRIES = 100;
const WARM_MS = 50;
const DEFAULT_VARIANT = 'default';

const data = (/** @type {any} */ body) => (Array.isArray(body?.data) ? body.data : []);
const advertised = (/** @type {any} */ model) => `${model.providerID}/${model.id}`;

/**
 * @typedef {{ models: any[], defaultModel: any, modes: any[], commands: any[], skills: any[], providers: Map<string, string> }} Catalog
 * @typedef {{ model?: { providerID: string, id: string, variant?: string }, agent?: string }} Selection
 */

/** One reading of the server's catalog, or null while a fresh server is still filling it. @returns {Promise<Catalog | null>} */
async function readCatalog(/** @type {import('./client.cjs').OpencodeClient} */ client, /** @type {string} */ directory) {
  const [models, preferred, agents, commands, skills, providers] = await Promise.all(
    /** @type {const} */ (['model.list', 'model.default', 'agent.list', 'command.list', 'skill.list', 'provider.list']).map((name) =>
      client.call(name, { directory }),
    ),
  );
  const enabled = data(models).filter((/** @type {any} */ m) => m.enabled !== false);
  const named = preferred?.data ? enabled.find((/** @type {any} */ m) => advertised(m) === advertised(preferred.data)) : enabled[0];
  const modes = data(agents).filter((/** @type {any} */ a) => a.mode !== 'subagent' && !a.hidden);
  if (!named || !modes.length) return null;
  const own = data(commands).filter((/** @type {any} */ c) => c.name !== 'compact');
  const taken = new Set(['compact', ...own.map((/** @type {any} */ c) => c.name)]);
  return {
    models: enabled,
    defaultModel: {
      providerID: named.providerID,
      id: named.id,
      variant: named.variants?.find((/** @type {any} */ v) => v.id === DEFAULT_VARIANT)?.id,
    },
    modes,
    commands: own,
    skills: data(skills).filter((/** @type {any} */ s) => !taken.has(s.id)),
    providers: new Map(data(providers).map((/** @type {any} */ p) => [p.id, p.name])),
  };
}

/**
 * The catalog, waited for: a folder the server has not served yet lists no plugins until it is ready, and until then its
 * models and the user's own agents (and which of them is the default) can be missing.
 */
async function loadCatalog(
  /** @type {import('./client.cjs').OpencodeClient} */ client,
  /** @type {string} */ directory,
  sleep = (/** @type {number} */ ms) => new Promise((r) => clock.setTimeout(r, ms)),
) {
  for (let i = 0; i < WARM_TRIES; i++) {
    const ready = data(await client.call('plugin.list', { directory })).length > 0;
    // a server that never lists a plugin is read as it is, in the end
    if (ready || i === WARM_TRIES - 1) {
      const found = await readCatalog(client, directory);
      if (found) return found;
    }
    await sleep(WARM_MS);
  }
  throw new Error('opencode listed no models or agents');
}

const modelOf = (/** @type {Catalog} */ c, /** @type {Selection} */ s) => s.model ?? c.defaultModel;
const findModel = (/** @type {Catalog} */ c, /** @type {any} */ ref) => c.models.find((m) => advertised(m) === advertised(ref));

const titled = (/** @type {string} */ id) =>
  id
    .split(/[_-]/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');

/** The session's config options. @param {Catalog} c @param {Selection} s */
function configOptions(c, s) {
  const model = modelOf(c, s);
  const variants = (findModel(c, model)?.variants ?? []).map((/** @type {any} */ v) => v.id);
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: advertised(model),
      options: [...c.models]
        .sort((a, b) => a.providerID.localeCompare(b.providerID) || a.name.localeCompare(b.name))
        .map((m) => ({ value: advertised(m), name: `${c.providers.get(m.providerID) ?? m.providerID} / ${m.name}` })),
    },
    ...(variants.length
      ? [
          {
            id: 'effort',
            name: 'Effort',
            description: 'Available effort levels for this model',
            category: 'thought_level',
            type: 'select',
            currentValue: variants.includes(model.variant) ? model.variant : DEFAULT_VARIANT,
            options: [...new Set([...variants, DEFAULT_VARIANT])].map((v) => ({ value: v, name: titled(v) })),
          },
        ]
      : []),
    {
      id: 'mode',
      name: 'Session Mode',
      category: 'mode',
      type: 'select',
      currentValue: s.agent ?? c.modes[0].id,
      options: c.modes.map((a) => ({ value: a.id, name: a.name ?? a.id, ...(a.description ? { description: a.description } : {}) })),
    },
  ];
}

/** @param {Catalog} c */
function availableCommands(c) {
  return [
    ...c.commands.map((x) => ({ name: x.name, description: x.description ?? '' })),
    { name: 'compact', description: 'Compact the session' },
    ...c.skills.map((x) => ({ name: x.id, description: x.description ?? '' })),
  ];
}

/**
 * The change a picked config value is: what to tell the server, and the selection after it.
 * @param {Catalog} c @param {Selection} s @param {string} id @param {unknown} value
 * @returns {{ operation: 'session.model' | 'session.agent', body: any, selection: Selection }}
 */
function choose(c, s, id, value) {
  const current = modelOf(c, s);
  if (id === 'mode') {
    if (!c.modes.some((a) => a.id === value)) throw new Error(`opencode has no mode ${String(value)}`);
    return { operation: 'session.agent', body: { agent: value }, selection: { ...s, agent: String(value) } };
  }
  /** @type {{ providerID: string, id: string, variant?: string } | null} */
  let model = null;
  if (id === 'model') {
    const found = c.models.find((m) => advertised(m) === value);
    if (found) model = { providerID: found.providerID, id: found.id };
  } else if (id === 'effort') {
    const variants = (findModel(c, current)?.variants ?? []).map((/** @type {any} */ v) => v.id);
    if (value === DEFAULT_VARIANT || variants.includes(value))
      model = { providerID: current.providerID, id: current.id, variant: String(value) };
  }
  if (!model) throw new Error(`opencode offers no ${id} ${String(value)}`);
  return { operation: 'session.model', body: { model }, selection: { ...s, model } };
}

/** An MCP server as ACP names one, as `serve`'s config. Its tools are called directly, never wrapped in opencode's code mode. */
function mcpConfig(/** @type {any} */ server) {
  const record = (/** @type {{ name: string, value: string }[] | undefined} */ pairs) =>
    Object.fromEntries((pairs ?? []).map((p) => [p.name, p.value]));
  if (server.type === 'http') return { type: 'remote', url: server.url, headers: record(server.headers), oauth: false, codemode: false };
  if (server.type) throw new Error(`opencode takes no ${server.type} MCP server`);
  return { type: 'local', command: [server.command, ...(server.args ?? [])], environment: record(server.env), codemode: false };
}

/** A file or image block as a prompt attachment, or the text it stands for. @returns {{ file?: object, text?: string, hidden?: string }} */
function partOf(/** @type {any} */ block) {
  const audience = block.annotations?.audience;
  const only = audience?.length === 1 ? audience[0] : null;
  if (block.type === 'text') return only === 'assistant' ? { hidden: block.text } : only === 'user' ? {} : { text: block.text };
  if (block.type === 'image') {
    const uri = block.data ? `data:${block.mimeType};base64,${block.data}` : block.uri;
    return uri ? { file: { uri, name: 'image' } } : {};
  }
  if (block.type === 'resource_link') return { file: { uri: block.uri, ...(block.name ? { name: block.name } : {}) } };
  if (block.type === 'resource') {
    const r = block.resource ?? {};
    if (typeof r.text === 'string') return { text: `[${r.uri}]\n${r.text}` };
    return r.blob ? { file: { uri: `data:${r.mimeType ?? 'application/octet-stream'};base64,${r.blob}` } } : {};
  }
  return {};
}

/**
 * A prompt as `serve` takes it: what to send as context first, and how to send the message (a command, a compaction, or a
 * prompt, with the skill a `/skill` message names).
 * @param {Catalog} c @param {any[]} blocks
 */
function promptOf(c, blocks) {
  const parts = blocks.map(partOf);
  const text = parts.flatMap((p) => (p.text === undefined ? [] : [p.text])).join('\n');
  const files = parts.flatMap((p) => (p.file ? [p.file] : []));
  const hidden = parts.flatMap((p) => (p.hidden === undefined ? [] : [p.hidden])).join('\n\n');
  const slash = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim());
  const name = slash?.[1];
  if (name === 'compact') return { hidden, operation: /** @type {const} */ ('session.compact'), body: {} };
  if (name && c.commands.some((x) => x.name === name))
    return { hidden, operation: /** @type {const} */ ('session.command'), body: { name, text: slash[2].trim(), files, delivery: 'steer' } };
  const skills = c.skills.filter((s) => s.id === name).map((s) => ({ id: s.id }));
  return {
    hidden,
    operation: /** @type {const} */ ('session.prompt'),
    body: { text, files, ...(skills.length ? { skills } : {}), delivery: 'steer' },
  };
}

module.exports = {
  loadCatalog,
  readCatalog,
  configOptions,
  availableCommands,
  choose,
  mcpConfig,
  promptOf,
  findModel,
  modelOf,
  WARM_TRIES,
};
