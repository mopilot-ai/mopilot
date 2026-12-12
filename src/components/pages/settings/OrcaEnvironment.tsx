// Settings → Git → a project whose scripts come from its orca.yaml: what it says, and approving a script that is waiting.
import { abbreviateHome } from '../../../lib/paths';
import { approvedScript } from '../../../store/worktreeScripts';
import type { ResolvedEnvironment } from '../../../lib/environments';
import { ChevronLeft } from '../../ui/icons';

const KINDS = [
  ['setup', 'Setup script', 'Runs in each new worktree before the agent starts working'],
  ['cleanup', 'Cleanup script', 'Runs before a worktree is removed'],
] as const;

/** Read where it is, as Orca's own file: edited in the repository, never from here. */
export function OrcaEnvironment({
  root,
  name,
  resolved,
  onBack,
  onChanged,
}: {
  root: string;
  name: string;
  resolved: ResolvedEnvironment;
  onBack: () => void;
  onChanged: () => void;
}) {
  return (
    <>
      <div className="env-head">
        <button className="link-muted" onClick={onBack}>
          <ChevronLeft size={14} /> Environments
        </button>
      </div>
      {resolved.notice && (
        <div className="config-warning" role="alert">
          {resolved.notice}
        </div>
      )}
      <section className="settings-group">
        <h2 className="settings-group-title">{name}</h2>
        <div className="settings-group-desc settings-path" data-env-source>
          Source: {resolved.files.map(abbreviateHome).join(', ')}
        </div>
      </section>
      {KINDS.map(([kind, title, desc]) => {
        const pending = resolved.pending?.[kind];
        const script = pending?.script ?? resolved[kind];
        if (!script) return null;
        return (
          <section className="settings-group" key={kind} aria-label={title}>
            <h2 className="settings-group-title">{title}</h2>
            <div className="settings-group-desc">{pending ? 'Waiting for your approval' : desc}</div>
            <pre className="setup-output">{script}</pre>
            {pending && (
              <button
                className="btn-pill soft"
                onClick={async () => {
                  await approvedScript(root, kind, pending, true);
                  onChanged();
                }}
              >
                Review
              </button>
            )}
          </section>
        );
      })}
    </>
  );
}
