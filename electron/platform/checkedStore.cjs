// Keep readable saved entries for display while retaining a validation failure that forbids replacing their full store.
const { readStoreFile } = require('./fsutil.cjs');

/** @param {string} file @param {string} what @param {((value: any) => boolean) | null} valid */
function readCheckedStore(file, what, valid = null) {
  let parsed = null;
  const result = readStoreFile(
    file,
    what,
    valid
      ? (value) => {
          parsed = value;
          return valid(value);
        }
      : null,
  );
  return { data: result.error ? parsed : result.data, error: result.error };
}

/**
 * Such a store's entries for a settings page: read again after a read that failed, and refused while nothing can be read,
 * since an empty list would say that nothing is saved.
 * @template T
 * @param {{ writeError: Error | null, load(): void, list(): T[] }} store
 * @returns {T[]}
 */
function listOrRefuse(store) {
  if (store.writeError) store.load();
  const list = store.list();
  if (store.writeError && !list.length) throw new Error("The file that keeps them is damaged or can't be opened.");
  return list;
}
module.exports = { readCheckedStore, listOrRefuse };
