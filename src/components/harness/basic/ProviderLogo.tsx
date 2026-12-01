// A provider's 20px logo beside its name in the provider lists: the one its catalog keeps (fetched by the main process, kept for
// the run), and while it loads, or when there is none or no network, a neutral rounded monogram of the same size.
import { useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import { ignoring } from '../../../lib/ignored';

/** What the main process answered per provider, so a list that shows again does not ask again; null: none. */
const known = new Map<string, string | null>();

export function ProviderLogo({ id, name, size = 20 }: { id: string; name: string; size?: number }) {
  const [url, setUrl] = useState<string | null | undefined>(known.get(id));
  useEffect(() => {
    if (known.has(id)) return setUrl(known.get(id));
    let current = true;
    native.providers
      .logo(id)
      .catch((e) => (ignoring(`load the logo of ${id}`)(e), null))
      .then((u) => {
        known.set(id, u);
        if (current) setUrl(u);
      });
    return () => {
      current = false;
    };
  }, [id]);
  const box = { width: size, height: size };
  if (url) return <img className="provider-logo" src={url} alt="" style={box} />;
  return (
    <span className="provider-logo provider-monogram" aria-hidden="true" style={{ ...box, fontSize: Math.round(size * 0.55) }}>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** Forget what was answered: a test starts each case from an empty cache. */
export const forgetLogos = () => known.clear();
