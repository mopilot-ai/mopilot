// The composer attachment tray owns selection edits, saved audio playback, previews and removal.
import type { Dispatch, SetStateAction } from 'react';
import type { Attachment } from '../../store/types';
import { AudioMessage } from './AudioMessage';
import { FileText, X } from '../ui/icons';
import { ZoomableImage } from '../ui/ImageLightbox';
import { withKeys } from '../../lib/listKeys';
import { SelectionChip } from './SelectionChip';
import { pastedTextLabel } from '../../../shared/pastedText.mjs';
import { openMessageLink } from '../../session/open';
import { editSelection, listedSelection, removeSelection } from '../../lib/annotations';
import { QuoteChip } from './QuoteChip';
import { useMissingPasted } from './useMissingPasted';
export function ComposerAttachments({
  attachments,
  onChange,
  onFocus,
  threadId,
}: {
  threadId: string | null;
  attachments: Attachment[];
  onChange: Dispatch<SetStateAction<Attachment[]>>;
  onFocus(): void;
}) {
  const missing = useMissingPasted(attachments);
  return (
    <>
      {attachments.some((a) => a.kind !== 'skill') && (
        <div className="attachments">
          <SelectionChip
            threadId={threadId}
            selections={attachments.filter(listedSelection)}
            onRemove={() => onChange((x) => x.filter((a) => !listedSelection(a)))}
            onEdit={(index, annotation) => {
              onChange((items) => editSelection(items, index, annotation));
              // like a new annotation's comment: a second Enter sends the message
              onFocus();
            }}
            onRemoveSelection={(index) => onChange((items) => removeSelection(items, index))}
          />
          {attachments.map(
            (a) =>
              a.quote && (
                <QuoteChip
                  key={a.quote.id}
                  quote={a.quote}
                  chatId={threadId}
                  onRemove={() => onChange((items) => items.filter((x) => x !== a))}
                />
              ),
          )}
          {withKeys(attachments, (a) => `${a.kind}:${a.path}`).map(
            ({ key, item: a, index: i }) =>
              a.kind !== 'selection' &&
              a.kind !== 'skill' && (
                <div
                  key={key}
                  className={`attachment ${a.kind}${missing.has(a.path) ? ' missing' : ''}`}
                  title={missing.has(a.path) ? 'The pasted text is gone. Remove this and paste it again.' : a.path}
                >
                  {a.kind === 'audio' ? (
                    <AudioMessage path={a.path} />
                  ) : a.kind === 'image' && a.previewUrl ? (
                    <ZoomableImage src={a.previewUrl} alt={a.name} path={a.path} />
                  ) : (
                    <>
                      <span className="attachment-icon">
                        <FileText size={14} />
                      </span>
                      {pastedTextLabel(a) ? (
                        // a real button: Tab reaches it and Enter previews the text like any attached file
                        <button type="button" className="attachment-name attachment-open" onClick={() => openMessageLink(a.path)}>
                          {pastedTextLabel(a, missing.has(a.path))}
                        </button>
                      ) : (
                        <span className="attachment-name">{a.name}</span>
                      )}
                    </>
                  )}
                  <button className="attachment-remove" onClick={() => onChange((x) => x.filter((_, j) => j !== i))} aria-label="Remove">
                    <X size={11} strokeWidth={2.5} />
                  </button>
                </div>
              ),
          )}
        </div>
      )}
    </>
  );
}
