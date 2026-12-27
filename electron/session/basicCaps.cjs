// The capability entries of the families MoPilot holds no model or account for (session/caps.cjs FAMILY_CAPS): a basic
// harness over ACP, whose session declares its modes, options and commands, and an agent's own CLI in a terminal, which
// declares nothing MoPilot drives.
const { acpBindings, terminalBindings } = require('../harness/bindings.cjs');
const { acpPlanOffered } = require('../../shared/acpMode.mjs');

/** The account lane of a harness MoPilot holds no account for (an agent's own CLI in a terminal signs itself in). */
const NO_ACCOUNTS = { failover: 'none', perChat: false, usage: 'none' };

/** What main knows of a basic harness's session: its account lane comes from the ACP identity driver. */
function acpNegotiated(o) {
  return { cliVersion: o.version ?? '', versionStatus: 'ok', probes: {}, accounts: o.accounts };
}

const BASIC_CAPS = {
  acp: {
    tier: /** @type {'basic'} */ ('basic'),
    bindings: (i) => acpBindings(i.acp, i.kind),
    probes: {},
    perChat: false,
    negotiated: (o) => acpNegotiated(o),
    read: async (o, c, q = o.acpQuirks?.(c.kind)) => ({
      model: null,
      negotiated: acpNegotiated({ accounts: o.accounts?.('acp') ?? { failover: 'none', perChat: false, usage: 'none' } }),
      harnessFlags: {},
      inst: null,
      fastBlocked: null,
      accountExtra: {},
      // a chat as it opens (c.opened): the catalog its harness's admission check saw stands in for the session
      acp: {
        ...(c.session?.acp ?? c.opened?.acp ?? {}),
        // only a plan mode this session can be put in: /plan and the Plan switch are offered by it
        plan: acpPlanOffered(c.session?.acp ?? c.opened?.acp, q?.plan) ? q.plan : null,
        agentModes: q?.agentModes ?? null,
        // its agent takes a message into the prompt that is running (opencode's _session/steering)
        steering: q?.steering === true,
      },
    }),
  },
  // an agent's own CLI in a terminal: no model, account or session MoPilot drives (terminalBindings)
  terminal: {
    tier: /** @type {'basic'} */ ('basic'),
    bindings: () => terminalBindings(),
    probes: {},
    perChat: false,
    negotiated: () => acpNegotiated({ accounts: NO_ACCOUNTS }),
    read: async () => ({
      model: null,
      negotiated: acpNegotiated({ accounts: NO_ACCOUNTS }),
      harnessFlags: {},
      inst: null,
      fastBlocked: null,
      accountExtra: {},
      acp: null,
    }),
  },
};

module.exports = { BASIC_CAPS, acpNegotiated, NO_ACCOUNTS };
