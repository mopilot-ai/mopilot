// browser_batch's handler for a browser host's tools: each step in order, under the rules of a call of its own, stopping at the first that fails with what ran so far in the answer.
const { ToolError, checkArgs } = require('../contract/registry.cjs');
const { runStep } = require('../contract/stepRules.cjs');
const { staleAfter } = require('./batchImages.cjs');
const { explainRefusal } = require('./refusals.cjs');

/**
 * @param {{ toolOf: (name: string) => ((args: any, ctx: any) => any) | undefined, specs: Record<string, { inputSchema: any }>, live: () => void,
 *           notes: { view: (tab: any, ctx: any) => Promise<string | null>, after: (ctx: any) => { type: 'text', text: string }[] }, state: (chatId: string) => string, refused?: any }} d
 *   toolOf: a tool's handler by its full name; live: throws once the tools are switched off; notes: what a step changed on the page and what it broke (pageNotes.cjs);
 *   state: the chat's tabs in one line; refused: which browser a refusal's advice names (refusals.cjs)
 * @returns {(args: any, ctx: any) => Promise<any[]>}
 */
function batchHandler({ toolOf, specs, live, notes, state, refused }) {
  return async (args, ctx) => {
    /** @type {any[]} */
    const content = [];
    const steps = args.actions || [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i] || {};
      const name = String(step.name || '').startsWith('browser_') ? String(step.name) : `browser_${step.name}`;
      const input = step.input && typeof step.input === 'object' ? step.input : {};
      const fail = async (/** @type {string} */ message) => {
        const left = steps.length - i - 1;
        content.push({
          type: 'text',
          text: `${i + 1}. ${name} failed: ${message}${left ? `\nNot executed: the ${left} later action${left === 1 ? '' : 's'}.` : ''}`,
        });
        // what the earlier steps changed on the page
        const view = ctx.touched ? await notes.view(ctx.touched, ctx) : null;
        if (view) content.push({ type: 'text', text: view });
        // what the steps broke, and the sign-in line the view's read asked for, as a call that ends well says them
        content.push(...notes.after(ctx));
        content.push({ type: 'text', text: state(ctx.chatId) });
        throw new ToolError(
          content
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n'),
          'batch_failed',
        );
      };
      if (ctx.signal?.aborted) await fail('the turn was stopped.');
      const run = name === 'browser_batch' || name === 'browser_script' ? undefined : toolOf(name);
      if (!run) return fail(`${name} is not a browser tool that can run in a batch.`);
      const bad = checkArgs(specs[name].inputSchema, input);
      if (bad) await fail(bad);
      try {
        live();
        const out = await staleAfter(
          content,
          name,
          input,
          runStep(ctx, name, input, () => run(input, ctx)),
        );
        for (const c of [].concat(out)) content.push(typeof c === 'string' ? { type: 'text', text: `${i + 1}. ${name}: ${c}` } : c);
      } catch (e) {
        if (e instanceof ToolError && e.code === 'batch_failed') throw e;
        return fail(String(explainRefusal(e, refused)?.message || e));
      }
    }
    return content;
  };
}

module.exports = { batchHandler };
