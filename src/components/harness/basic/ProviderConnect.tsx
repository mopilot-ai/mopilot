// A harness's Account section when it connects providers (Settings → its page), laid out as Claude Code's is: one account row
// per source that works now (its own free provider, then each connected provider: logo, name, a line under it, Remove), and Add
// provider as the last row. The server does the connecting and the removing; MoPilot keeps no key. A browser sign-in shows the
// provider's name: opencode's API names no account or email for one.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { native } from '../../../lib/native';
import type { ProviderRow } from '../../../lib/native/providers';
import { noteIgnored } from '../../../lib/ignored';
import { userError } from '../../../../shared/userError.mjs';
import { loadProviderModels } from '../../../session/harness/providerModels';
import { Group } from '../../pages/settings/Controls';
import { Plus } from '../../ui/icons';
import { BasicHarnessIcon } from '../../harnessPicker/HarnessPicker';
import { AccountHead } from '../AccountHead';
import { AddProviderDialog } from './AddProviderDialog';
import { ProviderLogo } from './ProviderLogo';

const count = (n: number) => `${n} ${n === 1 ? 'model' : 'models'}`;

/** The line under a source's name: how it is connected, then its models. */
export const sourceLine = (p: Pick<ProviderRow, 'via' | 'last4' | 'models'>) =>
  [p.via === 'key' ? (p.last4 ? `API key ····${p.last4}` : 'API key') : null, count(p.models)].filter(Boolean).join(' · ');

export function ProviderConnect({ harness, label, children }: { harness: string; label: string; children?: ReactNode }) {
  const [rows, setRows] = useState<ProviderRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  return (
    <>
      <Group title="Account">
        {working.map((p) => (
          <div key={p.id} className="acct-card" data-provider={p.id}>
            <AccountHead
              avatar={
                <span className="provider-avatar">
                  {p.builtin ? <BasicHarnessIcon id={harness} size={20} /> : <ProviderLogo id={p.id} name={p.name} />}
                </span>
              }
              name={p.builtin ? `${label} Free` : p.name}
              sub={sourceLine(p)}
              actions={
                p.removable && (
                  <button type="button" className="btn-pill" onClick={() => void remove(p)}>
                    Remove
                  </button>
                )
              }
            />
          </div>
        ))}
        {children}
        <button type="button" className="acct-add" onClick={() => setAdding(true)}>
          <Plus size={13} /> Add provider
        </button>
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
