// The notice in a chat, above the composer, when this phone or the computer it talks to is older than the other works with (docs/compatibility.md): one sentence, and the App Store button when the phone is the one to update. Behind EXPO_PUBLIC_MOPILOT_UPDATE_CARD.
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import type { FLOORS } from '../../../shared/compat.mjs';
import record from '../../config/version.json' with { type: 'json' };
import { APP_STORE_URL } from '../pairingCode';
import { updateNotice, type Peer, type UpdateNotice } from '../presentation/updateNotice';
import { capabilities, type Owned } from '../remote/client';
import { updateCardOn } from '../remote/updateCardFlag';
import { Button } from './ui';
import { Notice } from './Notice';

type Direct = { compat: (machineId: string) => Promise<{ name: string; version: unknown; floors: unknown }> };

/** The other end of the chat: the machine's Host when the phone reaches it directly, else the Mac. */
async function peerOf(request: Owned, via: { direct: Direct; machineId: string } | null): Promise<Peer> {
  if (via) return { kind: 'host', ...(await via.direct.compat(via.machineId)) };
  const caps = await capabilities(request);
  return { kind: 'mac', name: 'your computer', version: caps.app, floors: caps.floors };
}

export function UpdateCard({
  request,
  via,
  floors,
}: {
  request: Owned;
  via: { direct: Direct; machineId: string } | null;
  floors?: typeof FLOORS;
}) {
  const [notice, setNotice] = useState<UpdateNotice | null>(null);
  const on = updateCardOn();
  const direct = via?.direct;
  const machineId = via?.machineId;
  useEffect(() => {
    if (!on) return;
    let live = true;
    peerOf(request, direct && machineId ? { direct, machineId } : null).then(
      (peer) => live && setNotice(updateNotice(record.version, peer, floors)),
      // a computer that cannot be asked says nothing of itself: no notice
      () => live && setNotice(null),
    );
    return () => {
      live = false;
    };
  }, [on, request, direct, machineId, floors]);
  if (!on || !notice) return null;
  return (
    <View style={{ gap: 8, paddingHorizontal: 12, paddingVertical: 4 }}>
      <Notice text={notice.text} />
      {notice.phone && <Button title="Update MoPilot" onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => undefined)} />}
    </View>
  );
}
