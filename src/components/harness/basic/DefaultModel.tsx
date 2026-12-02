// A basic harness's "Default model" row in Settings: one select of the models it offers new chats (the working providers'
// for a harness that connects providers), writing the same default the composer's model picker does for new chats
// (session/acpControls chooseBasicConfig). A harness that declares no model choice lists the models it names, read only.
import { selectValues } from '../../../../shared/acpMode.mjs';
import { groupModelOptions, modelText } from '../../../harness/modelLabel';
import { ignoring } from '../../../lib/ignored';
import { chooseBasicConfig, useBasicSelection } from '../../../session/acpControls';
import type { BasicHarness } from '../../../session/harness/acp';
import { useProviderModels } from '../../../session/harness/providerModels';
import { Row, Select } from '../../pages/settings/Controls';

export function DefaultModel({ h }: { h: BasicHarness }) {
  const sel = useBasicSelection(null, h.id);
  const known = useProviderModels(h.id);
  const model = sel.options.find((o) => o.category === 'model' && o.type === 'select');
  if (model) {
    // one model listed under two groups is one choice; plan sub-providers come first so they don't hide behind base defaults
    const options: { value: string; label: string }[] = [];
    for (const g of groupModelOptions(selectValues(model), h.label, known)) {
      for (const v of g.items) {
        const value = String(v.value);
        if (!options.some((o) => o.value === value))
          options.push({ value, label: modelText(v.name || value, h.label, known.get(value)?.free) });
      }
    }
    return (
      <Row title="Default model">
        <Select
          value={String(model.currentValue ?? '')}
          width={220}
          options={options}
          onChange={(v) => void chooseBasicConfig(null, h.id, sel, model.id, v).catch(ignoring(`choose a ${h.label} default model`))}
        />
      </Row>
    );
  }
  const named = (h.catalog?.models?.availableModels ?? []).map((m) => modelText(m.name || m.modelId, h.label));
  return <Row title="Default model" desc={named.length ? [...new Set(named)].join(', ') : 'Listed after its first chat'} />;
}
