// A file a sent message names, as a chip that opens its preview; a pasted text reads as it did in the composer ("Pasted text · 40 KB").
import { useEffect, useState } from 'react';
import { pastedTextLabel, utf8Bytes } from '../../../../shared/pastedText.mjs';
import { native } from '../../../lib/native';
import { noteIgnored } from '../../../lib/ignored';
import { openMessageLink } from '../../../session/open';

/** The sizes read already: a message row redraws often, a kept file never changes. */
const sizes = new Map<string, number | null>();

/** The bytes of a kept pasted text, or null while unknown or for an old message whose file cannot be read. */
function usePastedBytes(path: string, pasted: boolean) {
  const [bytes, setBytes] = useState<number | null>(sizes.get(path) ?? null);
  useEffect(() => {
    if (!pasted || sizes.has(path)) return setBytes(sizes.get(path) ?? null);
    let current = true;
    native.fs
      .readText(path)
      .then((text) => (text === null ? null : utf8Bytes(text)))
      .catch((error: unknown) => (noteIgnored('read a sent pasted text', error), null))
      .then((size) => {
        sizes.set(path, size);
        if (current) setBytes(size);
      });
    return () => {
      current = false;
    };
  }, [path, pasted]);
  return bytes;
}

/** `path` is missing in a chat on a machine, whose messages name their files only: the chip then has nothing to open. */
export function SentFileChip({ file }: { file: { name: string; path?: string } }) {
  return file.path ? <OpenChip name={file.name} path={file.path} /> : <span className="mention-chip file">{chipLabel(file.name)}</span>;
}

const chipLabel = (name: string, bytes?: number) => pastedTextLabel({ kind: 'file', name, bytes }) ?? name;

function OpenChip({ name, path }: { name: string; path: string }) {
  const bytes = usePastedBytes(path, pastedTextLabel({ kind: 'file', name }) !== null);
  return (
    // a real link, so Tab reaches it and Enter opens the file like a click
    <a
      className="mention-chip file"
      href={path}
      title={path}
      onClick={(e) => {
        e.preventDefault();
        openMessageLink(path, undefined, e);
      }}
    >
      {chipLabel(name, bytes ?? undefined)}
    </a>
  );
}
