// A fake of the vault's ratchet calls over one `{ tx, rx }` value a test can read and change: the send state moves at once, the receive state moves at commit and is "saved" at flush.
import { RemoteCryptoError } from '../../shared/remote/crypto.mjs';

export function ratchetsOver(get: () => any, set: (pair: any) => void, o: { flush?: () => Promise<void>; epoch?: () => number } = {}) {
  return {
    async sealTx(_id: string, fn: any) {
      const pair = structuredClone(get());
      const out = fn(structuredClone(pair.tx));
      pair.tx = out.state;
      set(pair);
      return out.value;
    },
    async rxState(_id: string) {
      return structuredClone(get().rx);
    },
    commitRx(_id: string, from: number, next: any) {
      const pair = structuredClone(get());
      if (pair.rx.ctr !== from) throw new RemoteCryptoError('state', 'the saved counter moved');
      pair.rx = next;
      set(pair);
      return o.epoch?.() ?? 1;
    },
    epoch: () => o.epoch?.() ?? 1,
    flushRx: o.flush ?? (async () => {}),
  };
}
