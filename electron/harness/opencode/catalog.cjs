// opencode's model catalog from its server, as MoPilot's pickers and context meter read it: each connected provider's models
// with their real context window, price and whether opencode itself calls them free (the provider `opencode` and a zero input
// price: its own rule, kept in one place). 1.x answers `GET /provider`; 2.x answers `GET /api/model`.
const FREE_PROVIDER = 'opencode';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/** @param {unknown} v */
const price = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/**
 * @typedef {{ id: string, name: string, providerId: string, providerName: string, free: boolean, context: number | null,
 *   output: number | null, inputPrice: number | null, outputPrice: number | null, status: string }} CatalogModel
 * One model: `id` is the `provider/model` id its ACP session offers it under.
 */

/** opencode's rule for a free model. @param {string} providerId @param {number | null} inputPrice */
const isFree = (providerId, inputPrice) => providerId === FREE_PROVIDER && inputPrice === 0;

/** @param {string} providerId @param {string} modelId @param {string} providerName @param {Record<string, any>} m @param {unknown} cost @param {unknown} limit */
function entry(providerId, modelId, providerName, m, cost, limit) {
  const c = isRecord(cost) ? cost : {};
  const l = isRecord(limit) ? limit : {};
  const inputPrice = price(c.input);
  return {
    id: `${providerId}/${modelId}`,
    name: typeof m.name === 'string' && m.name ? m.name : modelId,
    providerId,
    providerName,
    free: isFree(providerId, inputPrice),
    context: count(l.context),
    output: count(l.output),
    inputPrice,
    outputPrice: price(c.output),
    status: typeof m.status === 'string' ? m.status : 'active',
  };
}

/**
 * 1.x: the models of the connected providers in a `/provider` answer (it lists every provider opencode knows, hundreds
 * of them, connected or not).
 * @param {unknown} body @returns {CatalogModel[]}
 */
function modelsFromProviders(body) {
  if (!isRecord(body) || !Array.isArray(body.all)) return [];
  const connected = new Set(Array.isArray(body.connected) ? body.connected : []);
  /** @type {CatalogModel[]} */
  const out = [];
  for (const p of body.all) {
    if (!isRecord(p) || typeof p.id !== 'string' || !connected.has(p.id) || !isRecord(p.models)) continue;
    const providerName = typeof p.name === 'string' && p.name ? p.name : p.id;
    for (const [key, m] of Object.entries(p.models)) {
      if (isRecord(m)) out.push(entry(p.id, typeof m.id === 'string' ? m.id : key, providerName, m, m.cost, m.limit));
    }
  }
  return out;
}

/**
 * 2.x: the enabled models in a `/api/model` answer; a model's price is its entry that has no context tier.
 * @param {unknown} body @returns {CatalogModel[]}
 */
function modelsFromApi(body) {
  const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  /** @type {CatalogModel[]} */
  const out = [];
  for (const m of data) {
    if (!isRecord(m) || typeof m.providerID !== 'string' || typeof m.modelID !== 'string' || m.enabled === false) continue;
    const costs = Array.isArray(m.cost) ? m.cost.filter(isRecord) : [];
    out.push(entry(m.providerID, m.modelID, m.providerID, m, costs.find((c) => !c.tier) ?? costs[0], m.limit));
  }
  return out;
}

module.exports = { FREE_PROVIDER, isFree, modelsFromProviders, modelsFromApi };
