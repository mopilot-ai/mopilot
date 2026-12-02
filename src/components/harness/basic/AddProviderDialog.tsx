// The Add provider dialog of a harness's Settings page: every provider its server lists, by name, each with one Connect.
// Connect starts the provider's browser sign-in, or opens a key field in its own row when it takes a key only; a provider
// with both signs in and keeps "Use an API key instead" in that flow. The server does the connecting: a key goes to it
// and is not kept here. Failures are one short line under the row.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useRef, useState } from 'react';
import { native } from '../../../lib/native';
import type { ProviderRow } from '../../../lib/native/providers';
import { userError } from '../../../../shared/userError.mjs';
import { Modal } from '../../ui/Modal';
import { ProviderLogo } from './ProviderLogo';
import { connectPlan, offered, type ConnectPlan } from './connectPlan';

/** What a row is doing: asking for a key, asking for a code from the browser, or waiting on the browser. */
type Step = { provider: string; mode: 'key' | 'code' | 'wait'; method: number; hint?: string | null } | null;

export function AddProviderDialog({
  harness,
  rows,
  onDone,
  onClose,
}: {
  harness: string;
  rows: ProviderRow[];
  /** a provider connected: the dialog is done and the page reads again */
  onDone: () => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [step, setStep] = useState<Step>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  // a sign-in the user left (Cancel, or the key link) must not close the dialog when the browser later answers
  const run = useRef(0);
  const { list: shown, split } = offered(rows, search);

  const leave = () => {
    run.current += 1;
    setStep(null);
    setText('');
    setError(null);
  };
  const connect = async (p: ProviderRow, plan: ConnectPlan) => {
    setError(null);
    setText('');
    // starting another provider ends whichever sign-in was waiting on the browser
    const mine = ++run.current;
    if (!plan.signIn) return setStep({ provider: p.id, mode: 'key', method: plan.key?.index ?? 0 });
    try {
      const started = await native.providers.signIn(harness, p.id, plan.signIn.index);
      if (mine !== run.current) return;
      if (started.mode === 'code') return setStep({ provider: p.id, mode: 'code', method: plan.signIn.index, hint: started.instructions });
      setStep({ provider: p.id, mode: 'wait', method: plan.signIn.index, hint: started.instructions });
      await native.providers.finishSignIn(harness, p.id, plan.signIn.index, null);
      if (mine === run.current) onDone();
    } catch (e) {
      if (mine !== run.current) return;
      setStep(null);
      setError(userError(e));
    }
  };
  const submit = async (p: ProviderRow, s: NonNullable<Step>) => {
    const value = text.trim();
    if (!value) return;
    setError(null);
    try {
      if (s.mode === 'key') await native.providers.setKey(harness, p.id, text);
      else await native.providers.finishSignIn(harness, p.id, s.method, value);
      onDone();
    } catch (e) {
      setError(userError(e));
    }
  };

  return (
    <Modal title="Add provider" onClose={onClose}>
      <input
        className="settings-input provider-search"
        type="text"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        aria-label="Search"
        placeholder="Search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="provider-list" data-provider-list={harness}>
        {shown.map((p, at) => {
          const plan = connectPlan(p);
          const mine = step?.provider === p.id ? step : null;
          return (
            <div key={p.id} className={`provider-item${split > 0 && at === split ? ' after-popular' : ''}`} data-provider={p.id}>
              <div className="provider-item-row">
                <ProviderLogo id={p.id} name={p.name} />
                <span className="provider-item-name">{p.name}</span>
                {mine ? (
                  <button type="button" className="btn-pill" onClick={leave}>
                    Cancel
                  </button>
                ) : (
                  <button type="button" className="btn-pill" onClick={() => void connect(p, plan)}>
                    Connect
                  </button>
                )}
              </div>
              {mine && mine.mode !== 'wait' && (
                <form
                  className="provider-item-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit(p, mine);
                  }}
                >
                  <input
                    className="settings-input"
                    type={mine.mode === 'key' ? 'password' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                    aria-label={mine.mode === 'key' ? `${p.name} key` : 'Code from the browser'}
                    placeholder={mine.mode === 'key' ? 'API key' : (mine.hint ?? 'Code')}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <button type="submit" className="btn-pill primary" disabled={!text.trim()}>
                    Connect
                  </button>
                </form>
              )}
              {mine?.mode === 'wait' && (
                <div className="provider-item-note" role="status">
                  {mine.hint ?? 'Finish in your browser…'}
                </div>
              )}
              {mine && mine.mode !== 'key' && plan.key && (
                <button
                  type="button"
                  className="provider-item-link"
                  onClick={() => {
                    leave();
                    setStep({ provider: p.id, mode: 'key', method: plan.key!.index });
                  }}
                >
                  Use an API key instead
                </button>
              )}
              {mine && error && (
                <div className="provider-connect-error" role="alert">
                  {error}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && !step && (
        <div className="provider-connect-error" role="alert">
          {error}
        </div>
      )}
    </Modal>
  );
}
