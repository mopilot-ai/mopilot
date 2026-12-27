// DEV ONLY: realistic fixtures for the phone renderer bake-off: real-chat [turns=60] a long coding chat with code, tables, images and Chinese turns; real-stream [delay] [prior] [lead] a live reply of about 2,000 words; real-home [n] a busy home list.
import { gridPng } from './fakeImages.mjs';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const FILES = [
  'src/checkout/price.ts',
  'src/checkout/cart.ts',
  'src/api/orders.ts',
  'src/db/migrations/0042_discounts.sql',
  'tests/price.test.ts',
  'src/ui/CartSummary.tsx',
  'src/lib/money.ts',
  'package.json',
  'src/server/routes.ts',
  'docs/pricing.md',
];
const NOUNS = [
  'discount',
  'rounding step',
  'cart total',
  'tax path',
  'order record',
  'migration',
  'cache entry',
  'retry loop',
  'currency helper',
  'feature flag',
  'webhook handler',
  'test fixture',
  'price list',
  'checkout flow',
];
const VERBS = ['multiplies', 'recomputes', 'rounds', 'serialises', 'skips', 'validates', 'retries', 'caches', 'normalises', 'drops'];
const FACTS = [
  'the value is computed in floating point and only rounded when it is displayed',
  'two callers disagree about whether the amount is in cents or in dollars',
  'the second request overwrites the first because both use the same idempotency key',
  'the cache is keyed by the cart id alone, so a changed coupon does not invalidate it',
  'the migration adds the column but the old rows keep a null that the reader treats as zero',
  'the test passes locally because the fixture happens to have only one line item',
];
const CJK = [
  '这个问题的根本原因是折扣在四舍五入之前就已经乘进了总价，所以三件 9.99 的商品打九折会差一分钱。',
  '我已经把舍入挪到最后一步，并且为这个边界情况补了一个测试，其余的结算路径没有改动。',
  '建议先在预发布环境跑一遍完整的结算流程，再合并到主分支，避免影响正在进行的订单。',
];
const code = (r, lines, n) => {
  const out = [`export function process${n}(items: LineItem[], options: Options = {}): Summary {`];
  while (out.length < lines - 1) {
    const k = Math.floor(r() * 6);
    const f = Math.floor(r() * 90);
    out.push(
      [
        `  const subtotal${f} = items.reduce((sum, item) => sum + item.price * item.quantity, 0); // cents`,
        `  if (options.discount && options.discount > 0) {`,
        `    total = Math.round(total * (1 - options.discount)); // round once, at the end`,
        `  }`,
        `  for (const item of items) { validate(item); cache.set(item.id, item); }`,
        `  logger.debug('priced ' + items.length + ' items', { total, currency: options.currency ?? 'USD' });`,
      ][k],
    );
  }
  out.push('  return { total, items, currency: options.currency ?? "USD" };', '}');
  return '```ts\n' + out.join('\n') + '\n```';
};
const table = (r, n) =>
  `| case | before | after | note |\n|---|---|---|---|\n` +
  Array.from(
    { length: 5 + (n % 3) },
    (_, i) =>
      `| ${i + 1} × ${(9 + r()).toFixed(2)} | ${(26 + r()).toFixed(2)} | ${(26 + r()).toFixed(2)} | ${['the cent that drifted', 'unchanged', 'now rounds once', 'tax not touched'][i % 4]} |`,
  ).join('\n');
const sentence = (r) => {
  const p = (a) => a[Math.floor(r() * a.length)];
  const k = r();
  if (k < 0.3) return `The ${p(NOUNS)} ${p(VERBS)} the value before \`${p(FILES)}\` sees it, because ${p(FACTS)}.`;
  if (k < 0.55) return `In **${p(FILES)}** the ${p(NOUNS)} ${p(VERBS)} each line, which is why ${p(FACTS)}.`;
  if (k < 0.75)
    return `See [the ${p(NOUNS)} notes](https://example.com/docs/${Math.floor(r() * 99)}) for the rule this follows, and \`${p(NOUNS).replace(/ /g, '_')}()\` for the call.`;
  return `That matters because ${p(FACTS)}, so the fix has to keep the ${p(NOUNS)} stable.`;
};
const words = (s) => s.split(/\s+/).filter(Boolean).length;
function reply(r, target, extras, cjk) {
  const parts = [];
  let w = 0;
  const push = (s) => {
    parts.push(s);
    w += words(s);
  };
  push(`## ${['What was wrong', 'The fix', 'Why it drifts', 'What I changed'][Math.floor(r() * 4)]}`);
  let mid = false;
  while (w < target || !mid) {
    const k = r();
    if (!mid && w > target / 2) {
      mid = true;
      for (const e of extras) push(e);
    }
    if (k < 0.45) push(Array.from({ length: 2 + Math.floor(r() * 3) }, () => sentence(r)).join(' '));
    else if (k < 0.65)
      push(
        Array.from(
          { length: 3 + Math.floor(r() * 3) },
          () => `- ${sentence(r)}${r() < 0.4 ? `\n  - ${sentence(r)}\n  - \`${FILES[Math.floor(r() * FILES.length)]}\` changes too` : ''}`,
        ).join('\n'),
      );
    else if (k < 0.8) push(Array.from({ length: 3 }, (_, i) => `${i + 1}. ${sentence(r)}`).join('\n'));
    else if (k < 0.9) push(`### ${['Edge cases', 'Follow-ups', 'Notes'][Math.floor(r() * 3)]}\n\n${sentence(r)} ${sentence(r)}`);
    else push(`> ${sentence(r)}`);
  }
  if (cjk) push(CJK[Math.floor(r() * CJK.length)]);
  return parts.join('\n\n');
}
const CMDS = [
  'cat src/checkout/price.ts',
  'rg -n "discount" src',
  'sed -n 1,120p src/checkout/cart.ts',
  'git log --oneline -8',
  'npm test -- --grep discount',
  'rg -n "Math.round" src',
  'ls tests',
  'git diff --stat',
  'npx tsc --noEmit',
  'cat package.json',
];
const stepRows = (r, n) =>
  Array.from({ length: n }, (_, i) => {
    const f = FILES[Math.floor(r() * FILES.length)];
    if (i % 4 === 3)
      return [
        'step',
        `Edited ${f}`,
        {
          detail: `Result (preview)\n--- a/${f}\n+++ b/${f}\n@@ -${10 + i},6 +${10 + i},8 @@\n-  const total = items.reduce((a, b) => a + b.price, 0) * (1 - d);\n+  const total = Math.round(items.reduce((a, b) => a + b.price, 0) * (1 - d));\n+  // round once, at the end\n   return total;`,
        },
      ];
    const c = CMDS[Math.floor(r() * CMDS.length)];
    return [
      'step',
      i % 2 ? `Ran ${c}` : `Read ${f}`,
      {
        detail: `Input (preview)\n${c}\n\nOutput (preview)\n${Array.from({ length: 6 }, (_, j) => `line ${j + 1} of the result for ${f}`).join('\n')}`,
      },
    ];
  });

export function realScenarios(app, chatFor, toNumber) {
  const fill = (chat, turns, seed) => {
    const r = rng(seed);
    const img = [
      gridPng(500, 1100, [200, 120, 60]),
      gridPng(900, 500, [60, 120, 200]),
      gridPng(600, 600, [80, 170, 90]),
      gridPng(500, 1000, [150, 80, 170]),
    ];
    let imgs = 0,
      codes = 0,
      tables = 0;
    const stats = { rows: 0, words: 0 };
    for (let i = 1; i <= turns; i++) {
      const isImg = imgs < 4 && i % Math.max(1, Math.floor(turns / 5)) === 3;
      app.row(
        chat,
        'user',
        i % 7 === 4
          ? '为什么折扣会差一分钱？顺便看一下 checkout 里的舍入。'
          : `Turn ${i}: ${['also check the migration', 'now fix the failing test', 'can you explain the retry loop', 'run the whole thing again', 'what is left to do'][i % 5]}.`,
        undefined,
        isImg ? { images: [img[imgs++]] } : {},
      );
      const nSteps = i % 3 === 0 ? 0 : 5 + Math.floor(r() * 16);
      for (const [role, text, extra] of stepRows(r, nSteps)) app.row(chat, role, text, undefined, extra);
      const extras = [];
      if (codes < 4 && i % Math.max(1, Math.floor(turns / 5)) === 1) {
        extras.push(code(r, 20 + Math.floor(r() * 41), i));
        codes++;
      }
      if (tables < 2 && i % Math.max(1, Math.floor(turns / 3)) === 2) {
        extras.push(table(r, i));
        tables++;
      }
      const text = reply(r, 200 + Math.floor(r() * 700), extras, i % 7 === 4);
      stats.words += words(text);
      app.row(chat, 'assistant', text);
    }
    stats.rows = chat.rows.length;
    return { ...stats, imgs, codes, tables };
  };
  return {
    'real-chat': {
      usage: 'real-chat [turns=60]',
      about: 'R1: a realistic long coding chat',
      run(args) {
        const [n] = args;
        const chat = chatFor('real coding session', 'Start of a long coding session on the checkout.', 'claude');
        const s = fill(chat, toNumber(n, 60, 400), 1234);
        return `chat ${chat.id}: ${JSON.stringify(s)} (title [bench] real coding session)`;
      },
    },
    'real-stream': {
      usage: 'real-stream [delay=15] [prior=6] [lead=0]',
      about: 'R2: live reply of ~2000 words',
      run(args) {
        const [delay, prior, lead] = args;
        const d = toNumber(delay, 15, 1000);
        const chat = chatFor(
          `real stream ${Date.now() % 100000}`,
          'Walk me through the rounding bug, fix it and show the evidence.',
          'claude',
        );
        fill(chat, prior !== undefined && Number(prior) >= 0 ? Number(prior) : 6, 99);
        const r = rng(777);
        const body = reply(r, 1100, [code(r, 38, 0), table(r, 1)], false) + '\n\n' + reply(r, 800, [], false);
        void app.enqueue(chat, async (t) => {
          if (Number(lead) > 0) await t.pause(Number(lead) * 1000);
          await t.say('I will read the pricing code first, then run the tests around the discount.', { delay: d });
          for (let i = 0; i < 6; i++) {
            const c = t.start(CMDS[i]);
            await t.pause(500);
            t.finish(c, `output of step ${i + 1}\n`);
          }
          await t.say(body, { delay: d });
          for (let i = 6; i < 9; i++) {
            const c = t.start(CMDS[i]);
            await t.pause(400);
            t.finish(c, `output of step ${i + 1}\n`);
          }
          await t.say('Done. The tests pass and the diff touches two files.', { delay: d });
        });
        return `chat ${chat.id}: streams ~${words(body)} words at a word per ${d} ms (${chat.title})`;
      },
    },
    'real-home': {
      usage: 'real-home [n=60]',
      about: 'R3: n chats of mixed state',
      run(args) {
        const [n] = args;
        const count = toNumber(n, 60, 300);
        const r = rng(4242);
        const PROJ = [{ project: 'mopilot' }, { project: 'web-shop' }, { project: 'dotfiles' }, {}];
        const T = [
          'Fix the discount rounding in checkout',
          'Why does the retry loop double-send orders',
          '把迁移脚本改成可重复执行',
          'Review PR 4821: pricing migration and the rollback plan for the nightly job',
          'Explain this stack trace',
          'Draft release notes',
          'Refactor CartSummary to hooks',
          'Investigate flaky test on CI',
        ];
        const made = [];
        for (let i = 0; i < count; i++) {
          const chat = app.add({
            id: `dev-real-${i}`,
            title: `${T[i % T.length]}${i >= T.length ? ` (${i})` : ''}`,
            harness: i % 3 === 0 ? 'claude' : 'codex',
            at: Date.now() - i * 37 * 60_000,
            ...PROJ[i % PROJ.length],
          });
          chat.pinned = i < 4;
          app.row(chat, 'user', `Question ${i}`);
          app.row(chat, 'assistant', sentence(r));
          made.push(chat);
        }
        for (const c of made.slice(4, 7))
          void app.enqueue(c, async (t) => {
            await t.say('Working through the change step by step. '.repeat(40), { delay: 400 });
          });
        for (const c of made.slice(7, 9))
          void app.enqueue(c, async (t) => {
            const x = t.start('rm -rf dist');
            await t.ask({ title: 'Run this command?', detail: 'rm -rf dist' });
            t.finish(x, '');
          });
        for (const c of made.slice(9, 11))
          void app.enqueue(c, async (t) => {
            t.fail('The model connection dropped');
          });
        return `${count} chats added (4 pinned, 3 running, 2 waiting, 2 failed); pull to refresh`;
      },
    },
  };
}
