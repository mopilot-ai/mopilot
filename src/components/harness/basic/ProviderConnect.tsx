// A harness's providers in its Settings page: "Models from" the ones that work now (its own free provider, then each
// connected one with Remove) and Add provider, which opens the dialog that lists every provider the harness's server knows.
// The server does the connecting and the removing; MoPilot keeps no key.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useCallback, useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import type { ProviderRow } from '../../../lib/native/providers';
import { noteIgnored } from '../../../lib/ignored';
import { userError } from '../../../../shared/userError.mjs';
import { loadProviderModels, useProviderModels } from '../../../session/harness/providerModels';
import { Group, Row } from '../../pages/settings/Controls';
import { ChevronDown } from '../../ui/icons';
import { BasicHarnessIcon } from '../../harnessPicker/HarnessPicker';
import { AddProviderDialog } from './AddProviderDialog';
import { ProviderLogo } from './ProviderLogo';

const count = (n: number) => `${n} ${n === 1 ? 'model' : 'models'}`;

export function ProviderConnect({ harness, label }: { harness: string; label: string }) {
  const [rows, setRows] = useState<ProviderRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const known = useProviderModels(harness);

  const load = useCallback(async () => {
    try {
      setRows(await native.providers.list(harness));
    } catch (e) {
      noteIgnored(`list the providers of ${harness}`, e);
      setError(userError(e));
      setRows([]);
    }
  }, [harness]);
  useEffect(() => {
    void load();
  }, [load]);

  /** What is connected decides what is offered: the providers and the models are read again. */
  const refresh = async () => {
    await load();
    void loadProviderModels(harness, true);
  };
  const remove = async (p: ProviderRow) => {
    setError(null);
    try {
      await native.providers.disconnect(harness, p.id);
      await refresh();
    } catch (e) {
      setError(userError(e));
    }
  };

  if (rows === null) return null;
  // the ones that work now: its own free provider while it lists models, and every connected one
  const working = rows.filter((r) => (r.builtin ? r.models > 0 || r.connected : r.connected));
  const modelsOf = (p: ProviderRow) => [...known.values()].filter((m) => m.providerId === p.id && (!p.builtin || m.free));
  return (
    <>
      <Group
        title="Models from"
        action={
          <button type="button" className="btn-pill" onClick={() => setAdding(true)}>
            + Add provider
          </button>
        }
      >
        {working.map((p) => (
          <div key={p.id} className="provider-source" data-provider={p.id}>
            <Row
              title={
                <span className="provider-title">
                  {p.builtin ? <BasicHarnessIcon id={harness} size={20} /> : <ProviderLogo id={p.id} name={p.name} />}
                  {p.builtin ? `${label} Free` : p.name}
                </span>
              }
              desc={count(p.models)}
              onClick={p.builtin ? () => setOpen(open === p.id ? null : p.id) : undefined}
            >
              {p.builtin ? (
                <ChevronDown size={14} className={open === p.id ? 'provider-chevron open' : 'provider-chevron'} />
              ) : (
                p.removable && (
                  <button type="button" className="btn-pill" onClick={() => void remove(p)}>
                    Remove
                  </button>
                )
              )}
            </Row>
            {p.builtin && open === p.id && (
              <div className="provider-models">
                {modelsOf(p).map((m) => (
                  <span key={m.id}>{m.name}</span>
                ))}
              </div>
            )}
          </div>
        ))}
        {error && (
          <div className="provider-connect-error" role="alert">
            {error}
          </div>
        )}
      </Group>
      {adding && (
        <AddProviderDialog
          harness={harness}
          rows={rows}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void refresh();
          }}
        />
      )}
    </>
  );
}
