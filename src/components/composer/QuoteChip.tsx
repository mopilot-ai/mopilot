// A chip for lines quoted from a file, in the draft and on the sent message: the file's name and lines, opening them on a click.
import { useStore } from '../../store/core';
import { openMessagePath } from '../../session/open';
import { useRemoteFolderValue } from '../../lib/chatMachine';
import { remoteCwd } from '../../lib/remoteFolder';
import { fileBaseName } from '../../lib/fileIcon';
import { quoteLines, type FileQuoteRange } from '../../../shared/fileQuotes.mjs';
import { FileText, X } from '../ui/icons';

export function QuoteChip({ quote, chatId, onRemove }: { quote: FileQuoteRange; chatId: string | null; onRemove?: () => void }) {
  const cwd = useStore((s) => (chatId ? (s.threads[chatId]?.cwd ?? '') : ''));
  const machine = useRemoteFolderValue(chatId, cwd);
  const label = `${fileBaseName(quote.path.replaceAll('\\', '/'))} ${quoteLines(quote)}${quote.truncated ? ' (cut)' : ''}`;
  const open = () =>
    openMessagePath(quote.path, machine ? remoteCwd(machine.machineId, machine.folder) : cwd, {
      line: quote.startLine,
      endLine: quote.endLine,
    });
  return (
    <div className="selection-chip-wrap">
      <div className="selection-chip quote-chip">
        <button
          type="button"
          className="selection-chip-trigger"
          title={quote.truncated ? `${quote.path} (the quote is cut: the selection was too long)` : quote.path}
          onClick={() => void open()}
        >
          <FileText className="selection-chip-icon" size={14} strokeWidth={1.6} />
          <span className="selection-chip-label">{label}</span>
        </button>
        {onRemove && (
          <button type="button" className="selection-chip-remove" onClick={onRemove} aria-label={`Remove quote ${label}`}>
            <span>
              <X size={12} strokeWidth={2} />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
