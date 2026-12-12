// The flag domain files, listed statically so every bundler and runtime resolves them (tests/flagDomains.invariant.test.ts checks the list).
import { DEFS as harness, PREFIXES as harnessPrefixes } from './harness.mjs';
import { DEFS as acp, PREFIXES as acpPrefixes } from './acp.mjs';
import { DEFS as browser, PREFIXES as browserPrefixes } from './browser.mjs';
import { DEFS as computer, PREFIXES as computerPrefixes } from './computer.mjs';
import { DEFS as shared, PREFIXES as sharedPrefixes } from './shared.mjs';
import { DEFS as host, PREFIXES as hostPrefixes } from './host.mjs';
import { DEFS as momo, PREFIXES as momoPrefixes } from './momo.mjs';
import { DEFS as bots, PREFIXES as botsPrefixes } from './bots.mjs';
import { DEFS as sessions, PREFIXES as sessionsPrefixes } from './sessions.mjs';
import { DEFS as chat, PREFIXES as chatPrefixes } from './chat.mjs';
import { DEFS as app, PREFIXES as appPrefixes } from './app.mjs';
import { DEFS as cli, PREFIXES as cliPrefixes } from './cli.mjs';
import { DEFS as phone, PREFIXES as phonePrefixes } from './phone.mjs';
import { DEFS as remote, PREFIXES as remotePrefixes } from './remote.mjs';

/** Every domain file's definitions, one array per domain. */
export const FLAG_DOMAINS = Object.freeze({
  harness,
  acp,
  browser,
  computer,
  shared,
  host,
  momo,
  bots,
  sessions,
  chat,
  app,
  cli,
  phone,
  remote,
});

/** Every domain file's owned key prefixes. */
export const FLAG_PREFIXES = Object.freeze({
  harness: harnessPrefixes,
  acp: acpPrefixes,
  browser: browserPrefixes,
  computer: computerPrefixes,
  shared: sharedPrefixes,
  host: hostPrefixes,
  momo: momoPrefixes,
  bots: botsPrefixes,
  sessions: sessionsPrefixes,
  chat: chatPrefixes,
  app: appPrefixes,
  cli: cliPrefixes,
  phone: phonePrefixes,
  remote: remotePrefixes,
});
