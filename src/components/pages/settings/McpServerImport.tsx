// Settings › Connectors › MCP servers › Import: the servers found in Claude Code's and Codex's configs, each with where it is configured and what it would run (a command in full, so it can be checked; an address without its query); the chosen ones are copied by main, and those files are never edited. The ones that were copied leave the choice, the ones that failed stay with their reason.
import { useCallback, useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import type { GatewayImportable } from '../../../lib/native/gateway';
import { errorText } from '../../../lib/ignored';
import { toast } from '../../../store/core';

export function McpServerImport({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<GatewayImportable[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failures, setFailures] = useState<{ id: string; reason: string }[]>([]);
  const [done, setDone] = useState(0);
  const read = useCallback(async () => {
    try {
      const r = await native.gateway.importList();
      setFound(r.ok ? r.found : []);
      setProblem(r.ok ? null : r.error);
    } catch (e) {
      setFound([]);
      setProblem(errorText(e));
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read]);
  const list = found ?? [];
  const can = (s: GatewayImportable) => !s.already && !s.problem;
  const toggle = (id: string) =>
    setChosen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const run = async () => {
    const picks = list.filter((s) => chosen.has(s.id) && can(s)).map((s) => ({ id: s.id, command: s.command }));
    setBusy(true);
    setFailures([]);
    setProblem(null);
    try {
      const r = await native.gateway.import(picks);
      if (!r.ok) setProblem(r.error);
      else {
        setDone(r.added);
        if (!r.failed.length) {
          toast(r.added === 1 ? 'Imported 1 server' : `Imported ${r.added} servers`, 'success');
          return onClose();
        }
        setFailures(r.failed.map((x) => ({ id: x.id, reason: x.error })));
        // what was copied is not offered again; what failed stays ticked
        setChosen(new Set(r.failed.map((x) => x.id)));
        await read();
      }
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const ticked = list.filter((s) => chosen.has(s.id) && can(s));
  return (
    <div className="mcp-panel" role="group" aria-label="Import MCP servers">
      <div className="mcp-panel-title">Found in Claude Code and Codex</div>
      {found === null && <div className="mcp-hint">Looking…</div>}
      {found?.length === 0 && !problem && <div className="mcp-hint">No servers found in their configs.</div>}
      {list.map((s) => (
        <label key={s.id} className="mcp-import-row">
          <input type="checkbox" checked={chosen.has(s.id) && can(s)} disabled={!can(s) || busy} onChange={() => toggle(s.id)} />
          <span className="mcp-import-text">
            <span className="mcp-import-name">
              {s.name} <span className="mcp-hint">{s.from}</span>
            </span>
            <code className="mcp-review-line">{s.command}</code>
            {s.secrets.length > 0 && <span className="mcp-hint">Keeps {s.secrets.join(', ')} (values stay hidden)</span>}
            {s.already && <span className="mcp-hint">Already added</span>}
            {s.problem && <span className="mcp-hint warn">{s.problem}</span>}
            {failures
              .filter((x) => x.id === s.id)
              .map((x) => (
                <span key={x.id} className="mcp-hint warn" role="alert">
                  {x.reason}
                </span>
              ))}
          </span>
        </label>
      ))}
      {done > 0 && failures.length > 0 && (
        <div className="mcp-hint" role="status">
          {done === 1 ? 'Imported 1 server' : `Imported ${done} servers`}
        </div>
      )}
      {problem && (
        <div className="mcp-hint warn" role="alert">
          {problem}
        </div>
      )}
      {ticked.some((s) => s.transport === 'stdio') && <div className="mcp-hint">Commands run on your computer once imported.</div>}
      <div className="mcp-actions">
        <button className="btn sm" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary sm" onClick={() => void run()} disabled={busy || ticked.length === 0}>
          {ticked.length > 0 ? `Import ${ticked.length}` : 'Import'}
        </button>
      </div>
    </div>
  );
}
