// Settings › Connectors › MCP servers › Add: a command or an address typed in, or a JSON config pasted, then the exact command to review before anything runs. Secrets (env values, headers, a token, a key in an address) go to main and are not shown again; a server that fails stays here with its reason, the ones that were added leave.
import { useState } from 'react';
import { Segmented } from './Controls';
import type { GatewayAuth } from '../../../lib/native/gateway';
import { addItems, draftOf, EMPTY_FIELDS, lineShown, pasteOf, type Fields, type Item, type Mode } from '../../../lib/mcpAdd';
import { toast } from '../../../store/core';
import { isEnter } from '../../../lib/focus';

const MODES: { value: Mode; label: string }[] = [
  { value: 'command', label: 'Command' },
  { value: 'address', label: 'Address' },
  { value: 'paste', label: 'Paste JSON' },
];
const SIGN_IN: { value: GatewayAuth; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'oauth', label: 'Sign in with browser' },
  { value: 'bearer', label: 'Token' },
];

export function McpServerAdd({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('command');
  const [auth, setAuth] = useState<GatewayAuth>('none');
  const [apart, setApart] = useState(true);
  const [f, setF] = useState<Fields>(EMPTY_FIELDS);
  /** the servers being reviewed before they are added; set once Review is pressed */
  const [review, setReview] = useState<Item[] | null>(null);
  const [failures, setFailures] = useState<{ id: string; name: string; reason: string }[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // typing again retires what the last attempt said
  const set = (k: keyof Fields) => (v: string) => (setF((was) => ({ ...was, [k]: v })), setFailures([]), setDone([]));
  const draft = draftOf(mode, f, auth, apart);
  const runs = (items: Item[]) => items.some((i) => i.spec.launch.type === 'stdio');
  // a key in an address can be kept apart unless the server already signs in another way
  const offerApart = draft.keyed.length > 0 && (mode === 'paste' || auth === 'none');
  // command mode always runs a command, so it always reviews first, even before anything is typed; address mode
  // never runs one; paste mode reviews only once a pasted command is actually there
  const reviews = mode === 'command' || runs(draft.items);

  const add = async (items: Item[]) => {
    setBusy(true);
    const { added, failed } = await addItems(items);
    setBusy(false);
    if (!failed.length) {
      toast(added.length === 1 ? `Added ${added[0].spec.name}` : `Added ${added.length} servers`, 'success');
      return onClose();
    }
    setFailures(failed.map((x) => ({ id: x.item.id, name: x.item.spec.name, reason: x.reason })));
    setDone(added.map((i) => i.spec.name));
    const kept = failed.map((x) => x.item);
    // the ones that were added leave the panel; what failed stays, as typed
    if (mode === 'paste') setF((was) => ({ ...was, paste: pasteOf(kept) }));
    setReview((was) => (was ? kept : was));
  };
  const next = () => (runs(draft.items) ? setReview(draft.items) : void add(draft.items));

  const ready = !busy && draft.items.length > 0;

  const notes = (
    <>
      {done.length > 0 && <div className="mcp-hint" role="status">{`Added ${done.join(', ')}`}</div>}
      {failures.map((x) => (
        <div key={x.id} className="mcp-hint warn" role="alert">
          {`${x.name}: ${x.reason}`}
        </div>
      ))}
    </>
  );

  if (review)
    return (
      <div className="mcp-panel" role="group" aria-label="Review before it runs">
        <div className="mcp-panel-title">{runs(review) ? 'This runs on your computer' : 'This connects to'}</div>
        {review.map((i) => (
          <div key={i.id} className="mcp-review">
            <div className="mcp-review-name">{i.spec.name}</div>
            <code className="mcp-review-line">{lineShown(i.spec)}</code>
            {i.spec.launch.type === 'stdio' && Object.keys(i.spec.launch.env).length > 0 && (
              <div className="mcp-hint">Environment variables: {Object.keys(i.spec.launch.env).join(', ')} (values stay hidden)</div>
            )}
            {failures
              .filter((x) => x.id === i.id)
              .map((x) => (
                <div key={x.id} className="mcp-hint warn" role="alert">
                  {x.reason}
                </div>
              ))}
          </div>
        ))}
        {done.length > 0 && <div className="mcp-hint" role="status">{`Added ${done.join(', ')}`}</div>}
        <div className="mcp-actions">
          {/* the keyboard lands on the way back, never on the button that runs the command */}
          <button className="btn sm" autoFocus onClick={() => (setReview(null), setFailures([]), setDone([]))} disabled={busy}>
            Back
          </button>
          <button className="btn primary sm" onClick={() => void add(review)} disabled={busy || !review.length}>
            {runs(review) ? 'Add and run' : 'Add'}
          </button>
        </div>
      </div>
    );

  return (
    <div
      className="mcp-panel"
      role="group"
      aria-label="Add an MCP server"
      // Enter in a one-line field goes on, as its button does; a text box keeps Enter for its lines
      onKeyDown={(e) => {
        if (!isEnter(e) || !ready || !(e.target as HTMLElement).matches('input:not([type="checkbox"])')) return;
        // taken here: the review puts the keyboard on Back, which this same key would otherwise press
        e.preventDefault();
        next();
      }}
    >
      <Segmented value={mode} options={MODES} onChange={setMode} label="How to add" className="mcp-modes" />
      {mode !== 'paste' && (
        <input
          className="text-input slim wide"
          aria-label="Name"
          placeholder="Name"
          value={f.name}
          onChange={(e) => set('name')(e.target.value)}
        />
      )}
      {mode === 'command' && (
        <>
          <input
            className="text-input slim wide mono"
            aria-label="Command"
            placeholder="npx -y @scope/server"
            value={f.line}
            onChange={(e) => set('line')(e.target.value)}
          />
          <textarea
            className="text-input mcp-text"
            aria-label="Environment variables"
            placeholder={'Environment variables, one per line\nNAME=value'}
            value={f.env}
            onChange={(e) => set('env')(e.target.value)}
          />
        </>
      )}
      {mode === 'address' && (
        <>
          <input
            className="text-input slim wide mono"
            aria-label="Address"
            placeholder="https://example.com/mcp"
            value={f.url}
            onChange={(e) => set('url')(e.target.value)}
          />
          <Segmented value={auth} options={SIGN_IN} onChange={setAuth} label="Sign-in" className="mcp-modes" />
          {auth === 'bearer' && (
            <input
              className="text-input slim wide"
              type="password"
              autoComplete="off"
              aria-label="Token"
              placeholder="Token"
              value={f.token}
              onChange={(e) => set('token')(e.target.value)}
            />
          )}
          <textarea
            className="text-input mcp-text"
            aria-label="Headers"
            placeholder={'Headers, one per line\nName: value'}
            value={f.headers}
            onChange={(e) => set('headers')(e.target.value)}
          />
        </>
      )}
      {mode === 'paste' && (
        <textarea
          className="text-input mcp-text tall mono"
          aria-label="JSON config"
          placeholder={'{ "mcpServers": { "name": { "command": "npx", "args": ["-y", "…"] } } }'}
          value={f.paste}
          onChange={(e) => set('paste')(e.target.value)}
        />
      )}
      {offerApart && (
        <label className="mcp-check">
          <input type="checkbox" checked={apart} onChange={(e) => setApart(e.target.checked)} />
          <span>{`The address holds a key (${draft.keyed.join(', ')}). Keep it apart.`}</span>
        </label>
      )}
      {draft.problems.map((p) => (
        <div key={p} className="mcp-hint warn" role="status">
          {p}
        </div>
      ))}
      {notes}
      <div className="mcp-actions">
        <button className="btn sm" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary sm" onClick={next} disabled={!ready}>
          {reviews ? 'Review' : 'Add'}
        </button>
      </div>
    </div>
  );
}
