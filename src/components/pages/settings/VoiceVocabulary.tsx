// Settings → Voice → Vocabulary: the words and names dictation writes as given, each with what it is heard as, for every
// project or for one.
import { useEffect, useRef, useState } from 'react';
import { Group, Row, Select } from './Controls';
import { setPrefs, toast, useStore } from '../../../store/core';
import { Pencil, Trash2 } from '../../ui/icons';
import { cancelOnEscape, isEnter } from '../../../lib/focus';
import {
  addEntries,
  cleanEntries,
  cleanEntry,
  MAX_ENTRIES,
  parseLines,
  replaceEntry,
  splitHeard,
  type VocabularyEntry,
} from '../../../../shared/dictationWords.mjs';

const EVERY = '';

export function Vocabulary() {
  const saved = useStore((s) => s.prefs.dictationVocabulary);
  const projects = useStore((s) => s.savedProjects);
  const entries = cleanEntries(saved);
  const [lines, setLines] = useState('');
  const [folder, setFolder] = useState(EVERY);
  const [editing, setEditing] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // the row whose Edit button takes the focus once drawn: the button that was pressed has gone with its row
  const back = useRef<number | null>(null);
  useEffect(() => {
    const at = back.current;
    if (at === null) return;
    back.current = null;
    (root.current!.querySelector<HTMLElement>(`[data-vocabulary-edit="${at}"]`) ?? box.current!).focus();
  });
  const scopes = [
    { value: EVERY, label: 'All projects' },
    ...projects.flatMap((p) => (p.roots[0] ? [{ value: p.roots[0].path, label: p.name }] : [])),
  ];
  // a removed project's words stay, named by their folder
  const scopeName = (path: string) => scopes.find((s) => s.value === path)?.label ?? path;
  const save = (next: VocabularyEntry[]) => setPrefs({ dictationVocabulary: next });
  const add = () => {
    const added = parseLines(lines, folder || undefined);
    if (!added.length) return;
    const { list, left } = addEntries(saved, added);
    save(list);
    setLines('');
    // Add is disabled now, so it can't keep the focus
    box.current!.focus();
    if (left) toast(`The vocabulary holds ${MAX_ENTRIES} entries; ${left} were not added`, 'error');
  };
  return (
    <Group title="Vocabulary" id="voice-vocabulary" desc="Words and names that dictation writes your way">
      <div ref={root} className="settings-rows">
        {entries.map((entry, i) =>
          editing === i ? (
            <EditEntry
              key={`${entry.folder ?? ''}\n${entry.term}`}
              entry={entry}
              scopes={scopes}
              onCancel={() => {
                back.current = i;
                setEditing(null);
              }}
              onSave={(next) => {
                const list = replaceEntry(entries, i, next);
                back.current = list.findIndex((e) => e.term === next.term && e.folder === next.folder);
                save(list);
                setEditing(null);
              }}
            />
          ) : (
            <Row
              key={`${entry.folder ?? ''}\n${entry.term}`}
              title={entry.term}
              desc={[entry.heard.length ? `Heard as ${entry.heard.join(', ')}` : '', entry.folder ? scopeName(entry.folder) : '']
                .filter(Boolean)
                .join(' · ')}
            >
              <button
                type="button"
                className="icon-btn"
                data-vocabulary-edit={i}
                aria-label={`Edit ${entry.term}`}
                onClick={() => setEditing(i)}
              >
                <Pencil size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${entry.term}`}
                onClick={() => {
                  // the row that moves up, else the one before, else the box for new words
                  back.current = Math.min(i, entries.length - 2);
                  setEditing(null);
                  save(entries.filter((_, at) => at !== i));
                }}
              >
                <Trash2 size={15} />
              </button>
            </Row>
          ),
        )}
      </div>
      <Row title="Add words" desc="One per line: Word, or Word = heard as, heard as">
        <Select label="Project for new words" value={folder} options={scopes} onChange={setFolder} />
        <button type="button" className="btn-pill" disabled={!lines.trim()} onClick={add}>
          Add
        </button>
      </Row>
      <div className="settings-pad tight">
        <textarea
          ref={box}
          className="text-area settings-textarea"
          rows={3}
          aria-label="Words to add"
          placeholder="useThreadStore = use thread store"
          value={lines}
          onChange={(e) => setLines(e.target.value)}
        />
      </div>
    </Group>
  );
}

function EditEntry({
  entry,
  scopes,
  onSave,
  onCancel,
}: {
  entry: VocabularyEntry;
  scopes: { value: string; label: string }[];
  onSave: (entry: VocabularyEntry) => void;
  onCancel: () => void;
}) {
  const [term, setTerm] = useState(entry.term);
  const [heard, setHeard] = useState(entry.heard.join(', '));
  const [folder, setFolder] = useState(entry.folder ?? EVERY);
  const done = () => {
    const next = cleanEntry({ term, heard: splitHeard(heard), folder });
    if (next) onSave(next);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (cancelOnEscape(e, onCancel) || !isEnter(e)) return;
    // or the Edit button that gets the focus back would take this Enter and open the row again
    e.preventDefault();
    done();
  };
  return (
    <div className="settings-row">
      <input
        className="text-input slim"
        aria-label="Word"
        value={term}
        autoFocus
        onKeyDown={keys}
        onChange={(e) => setTerm(e.target.value)}
      />
      <input
        className="text-input slim wide"
        aria-label="Heard as"
        placeholder="Heard as"
        value={heard}
        onKeyDown={keys}
        onChange={(e) => setHeard(e.target.value)}
      />
      <div className="settings-row-control">
        <Select label="Project" value={folder} options={scopes} onChange={setFolder} />
        <button type="button" className="btn-pill" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn-pill soft" disabled={!term.trim()} onClick={done}>
          Save
        </button>
      </div>
    </div>
  );
}
