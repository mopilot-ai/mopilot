// The line a connections link's prefilled sheet or dialog shows: that the fields came from a link, what to check, and the folder it opens afterwards.
export function LinkNotice({ ask, folder }: { ask: string; folder: string }) {
  return (
    <p className="machine-sheet-lede" role="note">
      From a link. {ask}
      {folder && (
        <>
          {' '}
          Then opens <code>{folder}</code>.
        </>
      )}
    </p>
  );
}
