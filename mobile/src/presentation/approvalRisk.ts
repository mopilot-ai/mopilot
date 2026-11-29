// Splits a tainted turn's card detail ("<action> · <why>: <quote>", taintLedger.cjs and originAction.cjs on the Mac) into the action alone, one short warning and the quoted text, so the code box holds only code.

/** The reasons the Mac's taint ledger appends, each with the short line the phone shows for it. */
const WHYS: readonly { lead: string; line: (rest: string) => string }[] = [
  {
    lead: 'page JavaScript can send data anywhere, and text read in this turn tried to instruct the agent',
    line: () => 'Text it read tried to instruct the agent',
  },
  { lead: 'text read in this turn tried to instruct the agent', line: () => 'Text it read tried to instruct the agent' },
  {
    lead: 'this submits to ',
    line: (rest) =>
      `Submits to ${rest.replace(/ after text read in this turn tried to instruct the agent$/, '')} after text it read tried to instruct the agent`,
  },
  {
    lead: 'the address carries ',
    line: (rest) => `The address carries ${rest.replace(/, read from another site in this turn$/, ', read from another site')}`,
  },
];
const SEP = ' · ';

export type ApprovalRisk = { action: string; warning: string | null; quote: string | null };

/** The detail as it is when it carries no known reason (a plain command stays whole). */
export function splitApprovalRisk(detail: string): ApprovalRisk {
  for (let at = detail.indexOf(SEP); at >= 0; at = detail.indexOf(SEP, at + 1)) {
    const tail = detail.slice(at + SEP.length);
    const why = WHYS.find((w) => tail.startsWith(w.lead));
    if (!why) continue;
    // the quote follows the reason after ": <origin>: " (the address reason has none); a submit's destination holds no ": " of its own
    const quoteAt = tail.search(/: [^\s"]+: "/);
    const reason = quoteAt >= 0 ? tail.slice(0, quoteAt) : tail;
    return {
      action: detail.slice(0, at),
      warning: why.line(reason.slice(why.lead.length)),
      quote: quoteAt >= 0 ? tail.slice(quoteAt + 2) : null,
    };
  }
  return { action: detail, warning: null, quote: null };
}
