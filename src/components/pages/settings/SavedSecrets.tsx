// Settings › Privacy › Saved secrets: each secret's name, chat and last use, and Delete. No value is ever read back.
import { native } from '../../../lib/native';
import { relativeTime } from '../../../lib/format';
import { toastFailure } from '../../../store/core';
import { useSavedSecrets } from '../../composer/useSavedSecrets';
import { Group, Row } from '../Settings';

export function SavedSecrets() {
  const { rows, load, chatName } = useSavedSecrets();
  return (
    <Group title="Secrets">
      <Row title="Saved secrets" desc="An agent that reads a secret's file can send it to its model." />
      {rows.map((s) => (
        <Row key={s.id} title={s.name} desc={`${chatName(s)} · used ${relativeTime(s.usedAt / 1000)}`}>
          <button
            type="button"
            className="btn-pill"
            aria-label={`Delete ${s.name}`}
            onClick={() => void native.secrets.remove(s.id).then(load, toastFailure("Couldn't delete the secret"))}
          >
            Delete
          </button>
        </Row>
      ))}
    </Group>
  );
}
