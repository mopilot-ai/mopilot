// window.native.providers's types (a basic harness's own providers), merged into NativeApi; the calls are declared in electron/bridge/providers.cjs.
export {};

/** One model its connected providers offer: `id` is the id its sessions list it under; windows and prices come from its server. */
export interface ProviderModel {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  /** the harness's own rule for a free model, applied to its data */
  free: boolean;
  /** context window in tokens */
  context: number | null;
  output: number | null;
  /** USD per million tokens */
  inputPrice: number | null;
  outputPrice: number | null;
  status: string;
}

/** A way to connect a provider: an API key, or a sign-in in the browser. `index` names it to the server. */
export interface ProviderMethod {
  index: number;
  kind: 'key' | 'browser';
  label: string;
}

export interface ProviderRow {
  id: string;
  name: string;
  connected: boolean;
  methods: ProviderMethod[];
  /** how many models it lists (the free ones, for the harness's own free provider) */
  models: number;
  /** the harness's own free provider: always there, never connected or removed */
  builtin: boolean;
  /** a connection can be removed from here */
  removable: boolean;
  /** its place among the providers the harness lists first, null when it is not one of them */
  popular: number | null;
  /** how a connected provider is connected: a key, a browser sign-in, or otherwise (its environment or config); null when it is not connected */
  via: 'key' | 'browser' | 'other' | null;
  /** the last four characters of a key, null when none is held or it is too short to show them */
  last4: string | null;
}

declare module '../native' {
  interface NativeApi {
    providers: {
      catalog(harness: string): Promise<ProviderModel[]>;
      list(harness: string): Promise<ProviderRow[]>;
      /** the provider's logo as a data URL, null when it has none or the network is down */
      logo(provider: string): Promise<string | null>;
      /** the key goes to the harness's own store and is not kept by MoPilot */
      setKey(harness: string, provider: string, key: string): Promise<void>;
      disconnect(harness: string, provider: string): Promise<void>;
      /** opens the sign-in page; `code`: the user pastes a code back, `auto`: finishing waits for the browser */
      signIn(harness: string, provider: string, method: number): Promise<{ mode: 'code' | 'auto'; instructions: string | null }>;
      finishSignIn(harness: string, provider: string, method: number, code?: string | null): Promise<void>;
    };
  }
}
