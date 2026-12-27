// One MCP server in Settings › Connectors › MCP servers: a line with its name, how it is reached, its state and its switch; opened, it shows sign-in, the agents it is offered to and when each gets a change, and Remove. Everything is keyed by the server's key, never its name.
import { useRef, useState } from 'react';
import { native } from '../../../lib/native';
import type { GatewayAgent, GatewayResult, GatewayServer } from '../../../lib/native/gateway';
import { MCP_AGENTS, reachedBy, stateOf, whenText } from '../../../lib/mcpServers';
import { errorText } from '../../../lib/ignored';
import { cancelOnEscape, isEnter } from '../../../lib/focus';
import { toast } from '../../../store/core';
import { Row, Toggle } from './Controls';
import { ChevronDown } from '../../ui/icons';

/** Runs a gateway call and says why it failed, so a refused change is never silent. */
async function attempt(call: () => Promise<GatewayResult>): Promise<boolean> {
  try {
    const r = await call();
    if (!r.ok) toast(r.error, 'error');
    return r.ok;
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

/** The token a server that takes one is signed in with, typed here and sent to main. */
function TokenRow({ server: s, onDone }: { server: GatewayServer; onDone: () => void }) {
  const [token, setToken] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setProblem(null);
    try {
      const r = await native.gateway.connect(s.key, { type: 'bearer', token: token.trim() });
      if (r.ok) return onDone();
      setProblem(r.error);
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  return (
    <Row title="Token" desc={problem ?? 'Kept encrypted on this computer and not shown again.'}>
      <input
        className="text-input slim"
        type="password"
        autoComplete="off"
        autoFocus
        aria-label={`Token for ${s.name}`}
        placeholder="Token"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        onKeyDown={(e) => {
          if (isEnter(e) && token.trim()) void save();
          // the field's Escape closes it and nothing else
          else cancelOnEscape(e, onDone);
        }}
      />
      <button className="btn sm" onClick={onDone}>
        Cancel
      </button>
      <button className="btn primary sm" disabled={!token.trim()} onClick={() => void save()}>
        Save
      </button>
    </Row>
  );
}

export function McpServerRow({ server: s }: { server: GatewayServer }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [typing, setTyping] = useState(false);
  // the button that opened the token field takes the keyboard back when the field goes
  const left = useRef(false);
  const addToken = (el: HTMLButtonElement | null) => {
    if (!el || el.disabled || !left.current) return;
    left.current = false;
    el.focus();
  };
  const { state, text } = stateOf(s);
  const signed = s.credential === 'saved' && s.auth !== 'none';
  const offered = (a: GatewayAgent) => !s.off.includes(a);
  // what is inside the row's line acts on its own, and does not open or close the row
  const own = {
    onClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
    onKeyDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
  };
  return (
    <div className="mcp-server" data-key={s.key}>
      <Row
        title={s.name}
        desc={
          <span className="mcp-target" title={reachedBy(s)}>
            {reachedBy(s)}
          </span>
        }
        onClick={() => setOpen(!open)}
      >
        <span className="mcp-server-line" {...own}>
          <span className={`mcp-state ${state}`} title={text}>
            {text}
          </span>
          <Toggle on={s.enabled} label={`${s.name} on or off`} onChange={(on) => attempt(() => native.gateway.setEnabled(s.key, on))} />
        </span>
        <ChevronDown size={14} className={`mcp-chevron ${open ? 'open' : ''}`} aria-hidden="true" />
      </Row>
      {open && (
        <div className="mcp-detail" role="group" aria-label={`Details of ${s.name}`}>
          {s.enabled && state === 'error' && (
            <Row title="Problem" desc={text}>
              <button className="btn sm" onClick={() => void attempt(() => native.gateway.restart(s.key))}>
                Try again
              </button>
            </Row>
          )}
          {s.auth !== 'none' && (
            <Row title="Sign-in" desc={s.signingIn ? 'Waiting for the browser' : signed ? 'Signed in' : 'Not signed in'}>
              {s.signingIn ? (
                <button className="btn sm" onClick={() => void attempt(() => native.gateway.cancelSignIn(s.key))}>
                  Cancel
                </button>
              ) : signed ? (
                <button className="btn sm" onClick={() => void attempt(() => native.gateway.disconnect(s.key))}>
                  Sign out
                </button>
              ) : s.auth === 'oauth' ? (
                <button className="btn sm" disabled={!s.enabled} onClick={() => void attempt(() => native.gateway.signIn(s.key))}>
                  Sign in
                </button>
              ) : (
                <button ref={addToken} className="btn sm" disabled={!s.enabled || typing} onClick={() => setTyping(true)}>
                  Add token
                </button>
              )}
            </Row>
          )}
          {typing && (
            <TokenRow
              server={s}
              onDone={() => {
                left.current = true;
                setTyping(false);
              }}
            />
          )}
          {MCP_AGENTS.map((a) => (
            <Row key={a.id} title={a.label} desc={s.enabled && offered(a.id) ? whenText(a) : 'Not offered'}>
              <Toggle
                on={offered(a.id)}
                label={`${s.name} for ${a.label}`}
                onChange={(on) => attempt(() => native.gateway.setAgent(s.key, a.id, on))}
              />
            </Row>
          ))}
          <Row title="Remove" desc={removing ? `Remove ${s.name} and forget its sign-in?` : undefined}>
            {removing ? (
              <>
                <button className="btn sm" onClick={() => setRemoving(false)}>
                  Keep
                </button>
                <button
                  className="btn danger sm"
                  onClick={() => void attempt(() => native.gateway.remove(s.key)).then((ok) => !ok && setRemoving(false))}
                >
                  Remove
                </button>
              </>
            ) : (
              <button className="btn danger sm" aria-label={`Remove ${s.name}`} onClick={() => setRemoving(true)}>
                Remove
              </button>
            )}
          </Row>
        </div>
      )}
    </div>
  );
}
