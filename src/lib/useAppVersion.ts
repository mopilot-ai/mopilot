// This app's version, read once from main: what a line that asks to update a Host compares the Host's with.
import { useEffect, useState } from 'react';
import { native } from './native';
import { ignoring } from './ignored';

export function useAppVersion() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => native.app.info())
      .then((info) => live && setVersion(info?.version ?? ''), ignoring('read the app’s version'));
    return () => {
      live = false;
    };
  }, []);
  return version;
}
