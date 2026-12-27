// The quiet "Set price" beside a model with no list price (Estimated cost and the Request log), and the dialog that sets, changes or removes the person's own price for it (prefs.modelPrices).
import { useState } from 'react';
import { Modal } from '../../ui/Modal';
import { setPrefs, useStore } from '../../../store/core';
import { badRate, hasListPrice, ownKey, ownPrices, priceKeyOf, priceOfFields, type PriceFields } from '../../../lib/modelPrices';

const FIELDS: readonly [keyof PriceFields, string][] = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['cacheRead', 'Cache read'],
];

/** Nothing for a model with a list price and no price of the person's, or with a name no price can be saved under. */
export function ModelPrice({ model }: { model: string }) {
  const saved = useStore((s) => s.prefs.modelPrices);
  const own = ownPrices(saved);
  const mine = ownKey(model, own);
  const key = mine ?? priceKeyOf(model);
  const [open, setOpen] = useState(false);
  if (key === null || (mine === null && hasListPrice(model))) return null;
  return (
    <span className="model-price">
      {mine !== null && <span className="model-price-own">your price</span>}
      <button className="link-muted" aria-label={`${mine === null ? 'Set' : 'Change'} price of ${model}`} onClick={() => setOpen(true)}>
        {mine === null ? 'Set price' : 'Change'}
      </button>
      {open && <PriceDialog model={model} priceKey={key} onClose={() => setOpen(false)} />}
    </span>
  );
}

function PriceDialog({ model, priceKey, onClose }: { model: string; priceKey: string; onClose: () => void }) {
  const own = ownPrices(useStore((s) => s.prefs.modelPrices));
  const had = Object.hasOwn(own, priceKey) ? own[priceKey] : null;
  const [fields, setFields] = useState<PriceFields>(() => ({
    input: String(had?.input ?? ''),
    output: String(had?.output ?? ''),
    cacheRead: String(had?.cacheRead ?? ''),
  }));
  const price = priceOfFields(fields);
  const save = (next: typeof own) => {
    setPrefs({ modelPrices: next });
    onClose();
  };
  return (
    <Modal title={`Price of ${model}`} onClose={onClose}>
      <form
        className="model-price-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (price) save({ ...own, [priceKey]: price });
        }}
      >
        <p className="model-price-hint">US dollars per million tokens. Counts for all recorded requests.</p>
        {FIELDS.map(([name, label]) => (
          <label key={name}>
            <span>{label}</span>
            <input
              inputMode="decimal"
              // the field keeps its name while the error under it shows
              aria-label={label}
              value={fields[name]}
              placeholder={name === 'cacheRead' ? 'Same as input' : undefined}
              aria-invalid={badRate(fields[name])}
              onChange={(e) => setFields((f) => ({ ...f, [name]: e.target.value }))}
            />
            {badRate(fields[name]) && (
              <span className="model-price-bad" role="alert">
                Enter a number from 0 to 10,000.
              </span>
            )}
          </label>
        ))}
        <div className="acct-dialog-actions">
          <button type="button" className="btn sm" onClick={onClose}>
            Cancel
          </button>
          <span style={{ flex: 1 }} />
          {had && (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                const { [priceKey]: _gone, ...rest } = own;
                save(rest);
              }}
            >
              Remove
            </button>
          )}
          <button type="submit" className="btn primary sm" disabled={!price}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
