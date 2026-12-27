// macOS's textutil turns the bytes of an RTF or ODT document into HTML, from stdin to stdout, loading nothing else.
const { execFile } = require('node:child_process');

const TEXTUTIL = '/usr/bin/textutil';
const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 20 * 1024 * 1024;

function textutilHtml(bytes, format, { run = execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return Promise.reject(new Error('This format can only be previewed on macOS.'));
  const args = ['-convert', 'html', '-format', format, '-stdin', '-stdout', '-noload', '-nostore'];
  return new Promise((resolve, reject) => {
    const child = run(TEXTUTIL, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT }, (error, stdout) => {
      // textutil exits 0 when it could not read the document: nothing written is the failure
      if (error || !stdout) reject(new Error('Could not read this document.', { cause: error }));
      else resolve(String(stdout));
    });
    // a converter that ends early closes the pipe: the callback reports what happened
    const stdin = /** @type {import('node:stream').Writable} */ (child.stdin);
    stdin.on('error', (error) => reject(new Error('Could not read this document.', { cause: error })));
    stdin.end(bytes);
  });
}

module.exports = { textutilHtml };
