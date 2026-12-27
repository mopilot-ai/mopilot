// A whole notebook from a machine: its cells, or its source as the other files there are shown.
import { lazy, Suspense, useState, type ComponentProps } from 'react';
import { PreviewLoading } from '../PreviewStatus';
import { RemoteText } from './RemoteText';

const Cells = lazy(() => import('../FileNotebookPreview').then((m) => ({ default: m.FileNotebookPreview })));

export function RemoteNotebook(props: ComponentProps<typeof RemoteText>) {
  // a cited line opens in the source, where it is marked
  const [source, setSource] = useState(!!props.line);
  // a new link into the tab that is already open counts as much as the one that opened it
  const at = `${props.path}:${props.line}:${props.endLine}`;
  const [cited, setCited] = useState(at);
  if (cited !== at) {
    setCited(at);
    setSource(!!props.line);
  }
  return (
    <>
      <button type="button" className="btn-pill remote-source-toggle" aria-pressed={source} onClick={() => setSource((v) => !v)}>
        {source ? 'View rendered' : 'View source'}
      </button>
      {source ? (
        <RemoteText {...props} />
      ) : (
        <Suspense fallback={<PreviewLoading />}>
          <Cells path={props.path} text={props.text} remote onRetry={() => setSource(true)} />
        </Suspense>
      )}
    </>
  );
}
