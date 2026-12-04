// The remote methods on the bots (phones only, while bots are on): the view and the owner's few actions, each through the bots' phone API (molly/phone.cjs). The service has already refused every one when bots are off.
const { RemoteError } = require('../serviceErrors.cjs');

/** The bots' phone API, once main made it and while bots are on. */
function botsOf(/** @type {any} */ svc) {
  const api = svc.bots();
  if (!api) throw new RemoteError('failed', 'Bots are off on this computer.');
  return api;
}

/** A refusal the bots made (an unknown item, a request already answered) in the words they gave. */
const said = (/** @type {() => any} */ work) =>
  Promise.resolve()
    .then(work)
    .catch((/** @type {any} */ error) => {
      throw typeof error?.code === 'string' ? new RemoteError(error.code === 'not_found' ? 'stale' : 'failed', error.message) : error;
    });

module.exports = {
  'bots.state': (svc) => botsOf(svc).view(),
  'bots.item.answer': (svc, _client, p) => said(() => botsOf(svc).answer(p.botId, p.number, p.text)).then(() => ({ answered: true })),
  'bots.item.comment': (svc, _client, p) => said(() => botsOf(svc).comment(p.botId, p.number, p.text)).then(() => ({ commented: true })),
  'bots.ask.allow': (svc, _client, p) => said(() => botsOf(svc).allow(p.botId, p.askId)).then((a) => ({ status: a.status })),
  'bots.ask.ignore': (svc, _client, p) => said(() => botsOf(svc).ignore(p.botId, p.askId)).then((a) => ({ status: a.status })),
  'bots.chat.open': (svc, _client, p) => said(() => botsOf(svc).openChat(p.botId, p.role)).then((r) => ({ chatId: r.chatId })),
  'bots.group.post': (svc, _client, p) => said(() => botsOf(svc).groupPost(p.groupId, p.text)).then((m) => ({ id: m.id })),
};
