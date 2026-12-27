// A preview that could not be shown: what happened, Retry where it can help, and the file's own program.
import { openFile } from '../../session/open';

export function PreviewFailure({
  path,
  message,
  onRetry,
}: {
  /** the file on this computer; absent for one on a machine, which no program here can open */
  path?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="empty-state preview-error">
      <div role="alert">{message}</div>
      <div className="preview-failure-actions">
        {onRetry && (
          <button className="btn" type="button" onClick={onRetry} aria-label="Retry file preview">
            Retry
          </button>
        )}
        {path !== undefined && (
          <button className="btn" type="button" onClick={() => openFile(path)}>
            Open with default app
          </button>
        )}
      </div>
    </div>
  );
}
