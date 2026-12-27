// The session rail's connector rows, as Claude Desktop's: every server, used and failing first, three before "Show more",
// and a click that signs in or reconnects one that needs it on the chat's own harness, or opens its management page.
import { useEffect, useRef, useState } from 'react';
import type { HarnessFamily } from '../../harness/family';
import { useStore, toast, toastFailure } from '../../store/core';
import { reconnectConnector, signInConnector, watchSignIns, type HeldReconnects } from '../../session/harness/connectorActions';
import { CONNECTORS_SHOWN, orderConnectors, usedServers } from '../../session/harness/connectorOrder';
import type { Connector } from '../../session/harness/mcpRows';
import { Plug } from '../ui/icons';
import { native } from '../../lib/native';
import { reachesOpenChats } from '../../lib/mcpServers';
import { navigate } from '../../store/panes';

/**
 * A row's progress since its click. `browser`: the harness finishes the sign-in itself, so another click starts over.
 * `finish`: the page can't call back (a claude.ai connector), so the next click reconnects.
 */
type Phase = 'opening' | 'browser' | 'finish' | 'reconnecting';
/** A phase holds for the row's action it was started for: one that changed state or action starts fresh. */
type Started = { phase: Phase; action: Connector['action'] };

/** A row's identity: a gateway server's key, never its name (two servers, a harness's own and the gateway's, may share a
 * name); the harness's own rows have no key but their own, so a name collision between two of theirs is still
 * possible and the row simply shows the last one under that id. */
const idOf = (row: Connector) => row.gateway ?? row.name;

/** What the row says at its end, and whether it asks for the user's click. */
function trailing(row: Connector, phase: Phase | undefined, held: HeldReconnects): { text: string; warn?: boolean; hint?: string } | null {
  if (row.state === 'attention') {
    if (phase === 'opening') return { text: 'Opening sign-in…' };
    if (phase === 'reconnecting' || held.reconnecting.includes(row.name)) return { text: 'Reconnecting…' };
    if (held.waiting.includes(row.name)) return { text: 'Reconnects when this turn finishes' };
    if (phase === 'browser')
      return { text: 'Finish in browser', warn: true, hint: 'Finish signing in in your browser. Click to start again.' };
    if (phase === 'finish') return { text: 'Reconnect', warn: true, hint: 'Finish signing in in your browser, then click to reconnect.' };
    return { text: row.action === 'connect' ? 'Connect' : row.action ? 'Reconnect' : 'Set up', warn: true, hint: row.status };
  }
  if (row.state === 'off') return { text: 'Off', hint: row.status };
  if (row.state === 'unavailable') return { text: 'Unavailable', hint: row.status };
  if (row.state === 'pending' || (row.state === 'configured' && row.status !== 'Configured')) return { text: row.status };
  return null;
}

export function SummaryConnectorRows({
  chatId,
  family,
  nativeId,
  rows,
  held,
  manage,
  refresh,
}: {
  chatId: string;
  family: HarnessFamily;
  nativeId: string;
  rows: Connector[];
  held: HeldReconnects;
  manage: () => void;
  refresh: () => void;
}) {
  const turns = useStore((s) => s.runtime[chatId]?.turns);
  const [started, setStarted] = useState<Record<string, Started>>({});
  const [all, setAll] = useState(false);
  // the order holds while the pointer or focus is in the list, so a row doesn't move under the click
  const [inside, setInside] = useState({ pointer: false, focus: false });
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const fresh = orderConnectors(rows, usedServers(turns ?? []));
  const ids = fresh.map(idOf);
  const byId = new Map(fresh.map((row) => [idOf(row), row]));
  const order = frozen ? [...frozen.filter((id) => byId.has(id)), ...ids.filter((id) => !frozen.includes(id))] : ids;
  const ordered = order.map((id) => byId.get(id)!);
  const shown = all ? ordered : ordered.slice(0, CONNECTORS_SHOWN);
  const enter = (where: 'pointer' | 'focus', now: boolean) => {
    const next = { ...inside, [where]: now };
    setInside(next);
    if (!next.pointer && !next.focus) setFrozen(null);
    else setFrozen((was) => was ?? ids);
  };
  const phaseOf = (row: Connector) => {
    const s = started[idOf(row)];
    return s && row.state === 'attention' && s.action === row.action ? s.phase : undefined;
  };
  const set = (row: Connector, phase: Phase | undefined) => {
    const id = idOf(row);
    setStarted(({ [id]: _, ...rest }) => (phase ? { ...rest, [id]: { phase, action: row.action } } : rest));
  };

  // a row that connected (or changed what it needs) forgets its last click, so the next time it needs sign-in it offers
  // Connect again; a row missing only while the list is re-read keeps it
  useEffect(() => {
    setStarted((was) => {
      const gone = rows.filter((row) => was[idOf(row)] && (row.state !== 'attention' || was[idOf(row)].action !== row.action));
      if (!gone.length) return was;
      const keep = { ...was };
      for (const row of gone) delete keep[idOf(row)];
      return keep;
    });
  }, [rows]);

  // a Codex sign-in reports its end: a failure is said, and either way the row starts fresh
  const startedNow = useRef(started);
  useEffect(() => {
    startedNow.current = started;
  });
  const signingIn = Object.values(started).some((s) => s.phase === 'browser');
  useEffect(() => {
    if (!signingIn) return;
    return watchSignIns(family, nativeId, (name, error) => {
      if (!startedNow.current[name]) return;
      if (error !== null) toastFailure(`Couldn't sign in to ${name}`)(error);
      setStarted(({ [name]: _, ...rest }) => rest);
    });
  }, [family, nativeId, signingIn]);

  const reconnect = (row: Connector) => {
    set(row, 'reconnecting');
    reconnectConnector(family, nativeId, row.name)
      .then(
        () => set(row, undefined),
        (error) => {
          set(row, undefined);
          toastFailure(`Couldn't reconnect ${row.name}`)(error);
        },
      )
      .finally(refresh);
  };
  const signIn = (row: Connector) => {
    set(row, 'opening');
    signInConnector(family, nativeId, row.name).then(
      (step) => {
        set(row, step === 'none' ? undefined : step);
        if (step === 'none') refresh();
      },
      (error) => {
        set(row, undefined);
        toastFailure(`Couldn't sign in to ${row.name}`)(error);
      },
    );
  };
  // a server from Settings › Connectors › MCP servers signs in, reconnects and turns off through the gateway, whatever the chat's harness
  const viaGateway = (row: Connector, phase: Phase | undefined, call: () => ReturnType<typeof native.gateway.signIn>, failure: string) => {
    set(row, phase);
    call()
      .then((r) => {
        if (!r.ok) toastFailure(failure)(r.error);
        // an agent that takes a new tool only in a new chat says so; one whose open chats take it has nothing to add
        else if (phase === 'opening' && !reachesOpenChats(family)) toast(`Signed in to ${row.name}. New chats can use it.`, 'success');
      }, toastFailure(failure))
      .finally(() => {
        set(row, undefined);
        refresh();
      });
  };
  const press = (row: Connector) => {
    if (row.gateway) {
      if (row.state !== 'attention') return manage();
      if (phaseOf(row)) return;
      const key = row.gateway;
      if (row.action === 'connect') return viaGateway(row, 'opening', () => native.gateway.signIn(key), `Couldn't sign in to ${row.name}`);
      if (row.action === 'reconnect')
        return viaGateway(row, 'reconnecting', () => native.gateway.restart(key), `Couldn't reconnect ${row.name}`);
      return navigate({ name: 'settings', section: 'connectors', find: 'MCP servers' });
    }
    if (row.state !== 'attention' || !row.action) return manage();
    const now = phaseOf(row);
    if (now === 'opening' || now === 'reconnecting' || held.waiting.includes(row.name) || held.reconnecting.includes(row.name)) return;
    if (row.action === 'reconnect' || now === 'finish') return reconnect(row);
    signIn(row);
  };

  return (
    <div
      className="summary-connector-list"
      role="group"
      aria-label="Connectors"
      onPointerEnter={() => enter('pointer', true)}
      onPointerLeave={() => enter('pointer', false)}
      onFocus={() => !inside.focus && enter('focus', true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) enter('focus', false);
      }}
    >
      {shown.map((row) => {
        const end = trailing(row, phaseOf(row), held);
        return (
          <div key={idOf(row)} className="summary-connector-item">
            <button
              type="button"
              className="summary-row summary-connector"
              title={end?.hint ?? row.status}
              aria-label={`${row.name}, ${end?.text ?? row.status}`}
              onClick={() => press(row)}
            >
              <Plug size={14} aria-hidden="true" />
              <span className="summary-label">{row.name}</span>
              {end && <span className={end.warn ? 'summary-hint warn' : 'summary-hint'}>{end.text}</span>}
            </button>
            {row.gateway && row.state === 'attention' && (
              <button
                type="button"
                className="summary-row summary-connector-off"
                onClick={() =>
                  viaGateway(row, undefined, () => native.gateway.setEnabled(row.gateway!, false), `Couldn't turn off ${row.name}`)
                }
              >
                Turn off this server
              </button>
            )}
          </div>
        );
      })}
      {ordered.length > CONNECTORS_SHOWN && (
        <button type="button" className="summary-row summary-connector-more" aria-expanded={all} onClick={() => setAll(!all)}>
          <span className="summary-label">{all ? 'Show less' : 'Show more'}</span>
        </button>
      )}
    </div>
  );
}
