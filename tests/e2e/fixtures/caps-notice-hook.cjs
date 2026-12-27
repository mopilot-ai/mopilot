// Loaded into the app's main process before it starts (the `mainRequire` fixture option). While `global.__capsNotice.armed` is set, the next look for a pasted text's file tells the window
// "capabilities changed", as main does when an account, a flag or a machine changes, and answers a moment later: the send that asked is then under way while the window asks again.
const { ipcMain } = require('electron');

const notice = { armed: false, given: 0 };
global.__capsNotice = notice;
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, answer) =>
  handle(
    channel,
    channel !== 'fs:exists'
      ? answer
      : async (event, file) => {
          if (notice.armed && /pasted-text/.test(String(file))) {
            notice.armed = false;
            notice.given += 1;
            event.sender.send('session:capsChanged');
            await new Promise((done) => setTimeout(done, 250));
          }
          return answer(event, file);
        },
  );
