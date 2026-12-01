// Settings → All agents: one row per installed harness (HarnessRows.tsx: quiet while ready, else its state and one thing
// to do), opening its page; one not installed is under Install another harness. Around the list, Update all and Check for
// updates (HarnessUpdatesBar); after it, "Prefer newest version" and the way to Accounts & billing. What new chats use is in
// General (NewChatsDefaults.tsx).
import { Fragment } from 'react';
import { navigate } from '../../store/panes';
import { toastFailure, useStore } from '../../store/core';
import { native } from '../../lib/native';
import { harnessPhase } from '../../harness/accountView';
import { HARNESS_LABEL, type HarnessId } from '../../harness/types';
import { useFreshBasics } from '../../session/harness/acp';
import { installedBasics } from '../../harness/launch';
import { Group, Row, Toggle } from '../pages/Settings';
import { ChevronRight } from '../ui/icons';
import { HarnessUpdatesBanner, HarnessUpdatesFoot } from './HarnessUpdatesBar';
import { RouteNotice } from './RouteNotice';
import { BasicRow, HarnessRow } from './HarnessRows';
import { useFirstClassStatus } from './NewChatsDefaults';

function HighestCliVersion() {
  const title = 'Prefer newest version';
  const on = useStore((s) => s.prefs.preferHighestCli === true);
  const save = async (value: boolean) => {
    try {
      if (!(await native.prefs.patch({ preferHighestCli: value }, []))) throw new Error('The change was refused.');
    } catch (error) {
      toastFailure("Couldn't save CLI version selection")(error);
    }
  };
  return (
    <Row title={title}>
      <Toggle label={title} on={on} onChange={save} />
    </Row>
  );
}

/** Every harness, one row each, and the way to accounts. */
export function AllHarnesses({ ids }: { ids: readonly HarnessId[] }) {
  // a harness installed since the list was read shows up when the page opens
  useFreshBasics();
  // the store's own list, filtered here: a selector returning a new array would re-render without end
  const basics = installedBasics(useStore((s) => s.basicHarnesses));
  // one that isn't installed is offered under Install another harness, as a basic one is
  const status = useFirstClassStatus();
  const installed = ids.filter((h) => harnessPhase(status[h]) !== 'missing');
  return (
    <>
      <section className="settings-group">
        <HarnessUpdatesBanner />
        <div className="settings-card hrows">
          {installed.map((h) => (
            <Fragment key={h}>
              <HarnessRow h={h} />
              <RouteNotice harness={h} label={HARNESS_LABEL[h]} />
            </Fragment>
          ))}
          {basics.map((b) => (
            <Fragment key={b.id}>
              <BasicRow b={b} />
              <RouteNotice harness={`acp:${b.id}`} label={b.label} />
            </Fragment>
          ))}
        </div>
        <HarnessUpdatesFoot />
      </section>
      {/* the page's settings after its list, one row each, as on every other Settings page */}
      <Group>
        <HighestCliVersion />
        <Row title="Accounts & billing" onClick={() => navigate({ name: 'settings', section: 'accounts' })}>
          <ChevronRight size={16} />
        </Row>
      </Group>
    </>
  );
}
