// The libsodium calls the phone's crypto binding makes, answered by the Mac side's native primitives so both ends of the rig seal and open the same bytes.
import * as E from '../../shared/remote/envelope.mjs';
import { createRequire } from 'node:module';

const native = createRequire(import.meta.url)('../../electron/platform/sodiumPrimitives.cjs').createSodiumPrimitives();
export { native };

export const sodium = {
  randombytes_buf: native.randomBytes,
  crypto_sign_keypair: () => {
    const p = native.edKeypair();
    return { publicKey: p.pk, privateKey: p.sk };
  },
  crypto_sign_detached: (msg: Uint8Array, sk: Uint8Array) => native.edSign(sk, msg),
  crypto_sign_verify_detached: (sig: Uint8Array, msg: Uint8Array, pk: Uint8Array) => native.edVerify(pk, msg, sig),
  crypto_aead_xchacha20poly1305_ietf_encrypt: (plain: Uint8Array, aad: string, _n: null, nonce: Uint8Array, key: Uint8Array) =>
    native.aeadSeal(key, nonce, plain, E.utf8(aad)),
  crypto_aead_xchacha20poly1305_ietf_decrypt: (_n: null, box: Uint8Array, aad: string, nonce: Uint8Array, key: Uint8Array) => {
    const value = native.aeadOpen(key, nonce, box, E.utf8(aad));
    if (value === null) throw new Error('[react-native-libsodium][crypto_aead_xchacha20poly1305_ietf_decrypt] failed');
    return value;
  },
};
