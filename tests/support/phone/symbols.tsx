// expo-symbols in the test DOM: a symbol keeps its SF name for a test to read (and its Material name, when it has one) and shows its text fallback, as a platform without the symbol does.
type Name = string | { ios: string; android?: string };
export const SymbolView = ({ name, fallback }: { name: Name; fallback?: any }) =>
  typeof name === 'string' ? (
    <span data-symbol={name}>{fallback}</span>
  ) : (
    <span data-symbol={name.ios} data-material={name.android}>
      {fallback}
    </span>
  );
