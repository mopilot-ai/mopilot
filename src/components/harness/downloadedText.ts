// How many bytes an install has downloaded, as the running line says it: whole KB, then MB, then GB to one decimal.

export function downloadedText(bytes: number): string {
  const mb = bytes / 1_000_000;
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (mb < 1000) return `${Math.round(mb)} MB`;
  return `${Number((mb / 1000).toFixed(1))} GB`;
}
