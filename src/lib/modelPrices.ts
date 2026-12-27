// The person's own list prices for models that have none (prefs.modelPrices, US dollars per million tokens): read with the Host's checks (shared/host/prices.mjs), and applied to the ledger's usage when it is shown, so a price counts for all history at once.
import { idsOf, isPrice, isPriceKey, parsePrices, priceFor, type Price } from '../../shared/host/prices.mjs';
import { pricedRows } from '../../shared/costSummary.mjs';
import type { LedgerUsageRow } from './native/ledger';
import { noteIgnored } from './ignored';

export type ModelPrices = Record<string, Price>;

/** The saved prices that pass the Host's checks, each entry on its own: a damaged one is left out, never the rest. */
export function ownPrices(raw: unknown): ModelPrices {
  const out: ModelPrices = {};
  for (const [model, price] of Object.entries(raw && typeof raw === 'object' ? raw : {}))
    try {
      Object.assign(
        out,
        parsePrices({ [model]: price }, (m) => new Error(m)),
      );
    } catch (error) {
      // the model reads as having no price, and can be given one again
      noteIgnored('read a saved model price', error);
    }
  return out;
}

/** The saved key whose price `model` takes, or null. Only the model itself (or a dated or wrapped form of it), never a longer name that starts alike. */
export function ownKey(model: string | null | undefined, own: ModelPrices): string | null {
  return (model && idsOf(model).find((id) => Object.hasOwn(own, id))) || null;
}

/** The key a new price for `model` is saved under, or null for a name that cannot hold one. */
export function priceKeyOf(model: string): string | null {
  return idsOf(model).find(isPriceKey) ?? null;
}

/** Whether `model` has a shipped list price. */
export const hasListPrice = (model: string): boolean => priceFor(model) !== null;

/** The rows with the person's prices applied, the ones priced that way marked `own`. */
export function withOwnPrices<R extends Omit<LedgerUsageRow, 'usd'> & { usd?: number | null }>(
  rows: R[],
  own: ModelPrices,
): (R & { usd: number | null; own?: boolean })[] {
  return rows.map((r) => {
    const key = ownKey(r.model, own);
    if (key === null) return { ...r, usd: r.usd === undefined ? pricedRows([r as never])[0].usd : r.usd };
    const [priced] = pricedRows([{ ...r, model: key } as never], own);
    return { ...r, usd: priced.usd, own: true };
  });
}

export type PriceFields = { input: string; output: string; cacheRead: string };
const NUMBER = /^\s*(\d+(\.\d*)?|\.\d+)\s*$/;
const readRate = (text: string) => (NUMBER.test(text) && isPrice(Number(text)) ? Number(text) : null);

/** Whether a typed field is refused; an empty one is only unfinished. */
export const badRate = (text: string): boolean => text.trim() !== '' && readRate(text) === null;

/** The price the three fields say, or null while one is missing or wrong. An empty cache read costs what input does. */
export function priceOfFields(f: PriceFields): Price | null {
  const input = readRate(f.input);
  const output = readRate(f.output);
  const cacheRead = f.cacheRead.trim() === '' ? undefined : readRate(f.cacheRead);
  if (input === null || output === null || cacheRead === null) return null;
  return { input, output, ...(cacheRead === undefined ? {} : { cacheRead }) };
}
