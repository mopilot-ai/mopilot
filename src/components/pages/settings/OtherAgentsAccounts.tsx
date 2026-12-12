// Accounts & billing → the other agents billed by one brand (Google: Antigravity, Gemini; opencode on its own): each
// installed one with who it runs as, its plan limits and its sign-in, as All agents lists it (HarnessRows BasicRow,
// without updates). Its heading is the brand alone, as every provider's is; they sign in and bill on their own, so a
// row opens the agent's own page. Ready ones first.
import type { BasicHarness } from '../../../session/harness/acp';
import { BasicRow } from '../../harness/HarnessRows';
import { orderBasics, type AgentsGroup } from './providerOrder';

export function OtherAgentsAccounts({ group }: { group: AgentsGroup<BasicHarness> }) {
  return (
    <>
      <div className="provider-head" data-agents={group.name}>
        <div className="provider-head-text">
          <h2 className="provider-name">{group.name}</h2>
        </div>
      </div>
      <section className="settings-group">
        <div className="settings-card hrows">
          {orderBasics(group.list).map((b) => (
            <BasicRow key={b.id} b={b} updates={false} />
          ))}
        </div>
      </section>
    </>
  );
}
