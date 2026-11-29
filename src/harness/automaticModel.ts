// An unpinned model choice (a switch with no model picked): the recommended model's name and capabilities, saving no concrete model id.
import type { HarnessModel } from './types';

export function automaticModel(models: HarnessModel[]): HarnessModel | undefined {
  const recommended = models.find((m) => m.isDefault) ?? models[0];
  return recommended ? { ...recommended, id: '', description: undefined, more: false } : undefined;
}
