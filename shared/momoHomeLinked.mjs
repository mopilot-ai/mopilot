// The other machines MoMo's home may use (#5474, `momo.hostLink`), read from the home's own Host (`host.momoLink { op: 'machines' }`): id, name and whether one waits for "Allow again" after a move, never its link. A Host that cannot say (an older one, the link switched off there) lists none.

/**
 * @param {(method: string, params: object) => Promise<any>} call a call to the home's Host
 * @param {(error: unknown) => void} report where a Host that could not be asked is noted
 * @returns {Promise<import('./momoView.ts').MomoLinkedMachineView[]>}
 */
export async function readLinked(call, report) {
  try {
    const answer = await call('host.momoLink', { op: 'machines' });
    const listed = Array.isArray(answer?.machines) ? answer.machines : [];
    return listed
      .filter((/** @type {any} */ m) => typeof m?.id === 'string' && typeof m.name === 'string')
      .map((/** @type {any} */ m) => ({ machineId: m.id, name: m.name, needsAllow: m.needsAllow === true }));
  } catch (error) {
    report(error);
    return [];
  }
}
