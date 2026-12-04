// What `opencode serve` asks the user: a permission, put to the chat as ACP's permission request, and a question (a form),
// put to it as ACP's form elicitation. Each answer goes back to the server; one nobody can show is declined, never guessed.
const { noteIgnored } = require('../../../ignored.cjs');
const { permissionCall } = require('./tools.cjs');
const { CHILD_META } = require('./translate.cjs');

const OPTIONS = [
  { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
  { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
  { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
];

const UNSHOWN =
  "The question couldn't be shown to the user in this client. Continue without an answer: make reasonable assumptions and state them, or ask the user in your reply if you can't proceed.";

/** Fields with only the keys that have a value: MoPilot's form check refuses a key it doesn't read, even an empty one. */
const compact = (/** @type {Record<string, unknown>} */ o) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

const choices = (/** @type {any} */ field) =>
  field.options.map((/** @type {any} */ o) => compact({ const: o.value, title: o.label, description: o.description }));

const otherKey = (/** @type {any} */ field) => `${field.key}_custom`;
const takesOwn = (/** @type {any} */ field) => !!(field.custom && field.options);

/** One of `serve`'s fields as form schema properties (a choice that also takes typed text gets a second field); null when it has no form. */
function propertiesOf(/** @type {any} */ f) {
  const base = { title: f.title, description: f.description };
  const own = takesOwn(f) ? [[otherKey(f), compact({ type: 'string', title: `${f.title ?? f.key} (other)` })]] : [];
  if (f.type === 'string') {
    const shape = f.options ? { type: 'string', oneOf: choices(f) } : { type: 'string', minLength: f.required ? 1 : undefined };
    return [[f.key, compact({ ...base, ...shape, default: f.default })], ...own];
  }
  if (f.type === 'multiselect' && f.options)
    return [
      [
        f.key,
        compact({
          ...base,
          type: 'array',
          items: { anyOf: choices(f) },
          minItems: f.required && !own.length ? 1 : undefined,
          default: f.default,
        }),
      ],
      ...own,
    ];
  if (f.type === 'number' || f.type === 'integer')
    return [[f.key, compact({ ...base, type: f.type, minimum: f.minimum, maximum: f.maximum, default: f.default })]];
  if (f.type === 'boolean') return [[f.key, compact({ ...base, type: 'boolean', default: f.default })]];
  return null;
}

/** A question's form as the chat's form schema, or null when it can't be shown as one. */
function schemaOf(/** @type {any} */ form) {
  if (!['question', 'websearch.provider'].includes(form.metadata?.kind)) return null;
  const fields = (form.fields ?? []).filter((/** @type {any} */ f) => !f.hidden);
  const properties = fields.map((/** @type {any} */ f) => (f.when?.length ? null : propertiesOf(f)));
  if (!fields.length || properties.includes(null)) return null;
  const required = fields.filter((/** @type {any} */ f) => f.required && !takesOwn(f)).map((/** @type {any} */ f) => f.key);
  return { type: 'object', properties: Object.fromEntries(properties.flat()), required };
}

/** The chat's answers as the server takes them: typed text joins or replaces its field's choice. */
function answerOf(/** @type {any} */ form, /** @type {any} */ content) {
  const out = [];
  for (const f of form.fields) {
    if (f.hidden) {
      if (f.default !== undefined) out.push([f.key, f.default]);
      continue;
    }
    let value = content[f.key];
    const own = takesOwn(f) ? content[otherKey(f)] : undefined;
    if (typeof own === 'string' && own.trim()) value = f.type === 'multiselect' ? [...(value ?? []), own] : own;
    if (value !== undefined) out.push([f.key, value]);
  }
  return Object.fromEntries(out);
}

/**
 * @typedef {object} AskContext
 * @property {import('./client.cjs').OpencodeClient} client
 * @property {(method: string, params: any, context?: any) => any} request the chat's side (AcpHost.onAgentRequest)
 * @property {import('./translate.cjs').Folded} session the chat's session
 */

/** The session the ask names, as the chat is told: a sub-agent's is marked as its. */
function childOf(/** @type {AskContext} */ o, /** @type {string} */ sessionID) {
  return o.session.children.get(sessionID);
}

/** A permission ask: the chat's answer, sent back. An ask the chat can't take (it is gone) is refused. */
async function askPermission(/** @type {AskContext} */ o, /** @type {any} */ ask, /** @type {Promise<void>} */ withdrawn) {
  const child = childOf(o, ask.sessionID);
  const tool = ask.source?.id ? (o.session.tools.get(`${ask.sessionID}:${ask.source.id}`) ?? null) : null;
  const toolCall = permissionCall({ ask, tool, cwd: o.session.cwd, servers: o.session.servers });
  if (child) {
    toolCall.toolCallId = `${child.id}:${toolCall.toolCallId}`;
    toolCall.title = child.title ? `${child.title}: ${toolCall.title}` : toolCall.title;
    /** @type {any} */ (toolCall)._meta = {
      ...toolCall._meta,
      [CHILD_META]: { id: child.id, parentID: child.parentID, depth: child.depth },
    };
  }
  let decision = 'reject';
  try {
    const res = await o.request('session/request_permission', { sessionId: o.session.id, toolCall, options: OPTIONS }, { withdrawn });
    const picked = res?.outcome?.outcome === 'selected' ? res.outcome.optionId : null;
    if (picked === 'once' || picked === 'always') decision = picked;
  } catch (error) {
    noteIgnored('ask the chat for a permission', error);
  }
  await o.client
    .call('permission.reply', { path: { sessionID: ask.sessionID, requestID: ask.id }, body: { decision } })
    // settled meanwhile (a stop, another client): nothing waits for this answer
    .catch((error) => noteIgnored('answer an opencode permission', error));
}

/** The context a deferred question answers through, as the ACP connection gives one (acp/incoming.cjs). */
function questionContext() {
  /** @type {any} */
  let done;
  const answered = new Promise((resolve) => {
    done = resolve;
  });
  let open = true;
  const context = {
    cancel: /** @type {() => void} */ (() => undefined),
    defer(/** @type {() => void} */ cancel) {
      context.cancel = cancel;
      return answered;
    },
    respond(/** @type {any} */ result, /** @type {unknown} */ error) {
      if (!open) return { status: 'retired' };
      open = false;
      done(error ? null : result);
      return { status: 'written' };
    },
  };
  return { context, answered };
}

/**
 * A question. Returns what cancels its card (the server settled it elsewhere) and when it is dealt with.
 * @param {AskContext} o @param {any} form @param {boolean} shows whether the chat takes forms
 */
function askForm(o, form, shows) {
  const decline = () =>
    o.client
      .call('form.cancel', { path: { sessionID: form.sessionID, formID: form.id } })
      .catch((error) => noteIgnored('decline an opencode question', error));
  const schema = shows ? schemaOf(form) : null;
  if (!schema) return { cancel: () => undefined, done: decline() };
  const { context, answered } = questionContext();
  let settledElsewhere = false;
  const run = async () => {
    const child = childOf(o, form.sessionID);
    const toolId = form.metadata?.tool?.id;
    try {
      // the chat answers through the context (what this returns settles with that answer)
      await o.request(
        'elicitation/create',
        {
          mode: 'form',
          sessionId: o.session.id,
          ...(toolId ? { toolCallId: child ? `${child.id}:${toolId}` : toolId } : {}),
          message: child?.title ? `${child.title}: ${form.title}` : form.title,
          requestedSchema: schema,
        },
        context,
      );
    } catch (error) {
      noteIgnored('show an opencode question', error);
      context.respond(null, error);
    }
    const response = await answered;
    if (settledElsewhere) return;
    if (response?.action !== 'accept') return decline();
    await o.client
      .call('form.reply', {
        path: { sessionID: form.sessionID, formID: form.id },
        body: { answer: answerOf(form, response.content ?? {}) },
      })
      .catch((error) => {
        noteIgnored('answer an opencode question', error);
        return decline();
      });
  };
  return {
    cancel: () => {
      settledElsewhere = true;
      context.cancel();
      context.respond(null, new Error('settled'));
    },
    done: run(),
  };
}

module.exports = { askPermission, askForm, schemaOf, answerOf, questionContext, OPTIONS, UNSHOWN };
