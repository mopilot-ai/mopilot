// Who asked, for a card a command line call raises: main runs a command's tool call inside this context, and the card reads it, so "Allow … to run this in a terminal?" can say the command line asked (electron/cli/server.cjs).
const { AsyncLocalStorage } = require('node:async_hooks');

const origin = new AsyncLocalStorage();
/** What a card says when the command line asked. */
const ASKED_BY_CLI = 'Asked by the command line.';

/** Runs `fn` as a call the command line made. @template T @param {() => T} fn @returns {T} */
const asCommandLine = (fn) => origin.run({ by: 'cli' }, fn);
/** Whether the call being served is the command line's. */
const askedByCommandLine = () => origin.getStore()?.by === 'cli';

/** The params of a terminal card, marked when the command line asked (the card then says so). @template {object} P @param {P} params */
const cardParams = (params) => (askedByCommandLine() ? { ...params, asked: 'command line' } : params);

module.exports = { asCommandLine, askedByCommandLine, cardParams, ASKED_BY_CLI };
