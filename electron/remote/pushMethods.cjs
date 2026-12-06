// Which push methods a phone makes (phone only), and when the Lock Screen ones are offered: only while this Mac takes answers from notifications (app/lockScreen.cjs, on the service's push settings).
'use strict';

const LOCK_METHODS = ['push.cardKey.ack', 'push.card.answer'];
const PUSH_METHODS = Object.freeze(['push.settings.get', 'push.settings.set', ...LOCK_METHODS]);

/** Whether `method` is offered by this service now; true for every method but a Lock Screen one on a Mac that takes none. */
const pushOffered = (/** @type {any} */ svc, /** @type {string} */ method) =>
  !LOCK_METHODS.includes(method) || svc.pushSettings?.lockScreen?.enabled() === true;

module.exports = { PUSH_METHODS, pushOffered };
