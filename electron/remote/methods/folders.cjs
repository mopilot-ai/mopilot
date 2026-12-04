// The remote method that browses this Mac's folders for a phone's new chat; offered only while the service says so (`remote.folderPicker`).
const { listFolders } = require('../folders.cjs');

module.exports = {
  'folders.list': async (svc, client, p) => {
    const listing = await listFolders(svc.folders.home(), p.path, { query: p.query, own: svc.folders.own?.() });
    // a phone the Mac removed meanwhile learns nothing
    svc.assertPaired(client);
    return listing;
  },
};
