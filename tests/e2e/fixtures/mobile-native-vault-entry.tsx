// CI-only simulator entry checks production vault persistence and pair-scoped routing across two launches.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { registerRootComponent } from 'expo';
import * as SQLite from 'expo-sqlite';
import { openVaultStorage } from './src/platform/vault';
import { phonePrimitives } from './src/platform/crypto';
import { createRelayRouting } from './src/relayRouting';
import { phoneSnapshot } from './src/snapshot';
import { createPhoneVault } from '../shared/remote/phoneVault.mjs';
import { checkRouting } from './mobile-native-vault-routing.mjs';
import App from './App';

function NativeVaultCheck() {
  const [status, setStatus] = useState('MOBILE VAULT RUNNING');
  useEffect(() => {
    void (async () => {
      try {
        const storage = await openVaultStorage();
        const vault = createPhoneVault({ ...storage, prim: phonePrimitives() });
        const id = await vault.getInstallId();
        const raw = await storage.transaction((row) => row.read());
        if (!raw || raw.includes(id)) throw new Error('vault row is not sealed');
        const db = await SQLite.openDatabaseAsync('native-check.db');
        await db.execAsync('CREATE TABLE IF NOT EXISTS checkpoint (id TEXT NOT NULL)');
        const prior = await db.getFirstAsync<{ id: string }>('SELECT id FROM checkpoint LIMIT 1');
        if (prior && prior.id !== id) throw new Error('vault identity changed after restart');
        if (!prior) await db.runAsync('INSERT INTO checkpoint (id) VALUES (?)', id);
        checkRouting({ createRelayRouting, phoneSnapshot });
        setStatus(`${prior ? 'MOBILE VAULT SECOND PASS' : 'MOBILE VAULT FIRST PASS'}\nMOBILE ROUTING PASS`);
      } catch (error) {
        console.error('MOBILE VAULT FAIL', error instanceof Error ? error.message.slice(0, 300) : 'Native storage check failed');
        setStatus('MOBILE VAULT FAIL');
      }
    })();
  }, []);
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: 18, textAlign: 'center', marginTop: 48 }}>{status}</Text>
      <App />
    </View>
  );
}
registerRootComponent(NativeVaultCheck);
