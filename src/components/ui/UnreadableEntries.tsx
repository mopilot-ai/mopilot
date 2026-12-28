// Says that some recorded Computer History entries are missing from what is shown or shared, because they could not be read.
export function UnreadableEntries({ count, className }: { count: number; className: string }) {
  return <div className={className}>{count === 1 ? "1 entry couldn't be read." : `${count} entries couldn't be read.`}</div>;
}
