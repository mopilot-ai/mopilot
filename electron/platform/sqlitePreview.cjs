// Reads tables of a SQLite file for the file pane with the system sqlite3, read-only, in a process that can be killed.
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { filePreviewKind } = require('../../shared/filePreview.mjs');

const SQLITE = '/usr/bin/sqlite3';
const PAGE = 100;
const MAX_TABLES = 500;
const MAX_COLUMNS = 100;
const MAX_CELL = 1000;
const TIMEOUT_MS = 8000;
const COUNT_TIMEOUT_MS = 2000;
const MAX_OUTPUT = 16 * 1024 * 1024;
const HEADER = 'SQLite format 3\0';

const NOT_DATABASE = 'This file isn’t a SQLite database, or it is encrypted.';
const TOO_SLOW = 'This table takes too long to read.';

/** A failure in the person's words. */
class Unreadable extends Error {
  constructor(message, retry = false) {
    super(message);
    this.retry = retry;
    /** sqlite3 could not open the file */
    this.closed = false;
  }
}

const identifier = (name) => `"${name.replaceAll('"', '""')}"`;
const literal = (text) => `'${text.replaceAll("'", "''")}'`;

function failure(error, stderr) {
  if (error.code === 'ENOENT') return new Unreadable('SQLite is missing on this computer.');
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return new Unreadable('This table is too large to preview.');
  if (error.killed) return new Unreadable(TOO_SLOW, true);
  const said = String(stderr);
  if (/database is locked|database is busy/i.test(said)) return new Unreadable('The database is in use by another program.', true);
  if (/readonly database/i.test(said)) return new Unreadable('A write to this database wasn’t finished. Open it in its app.');
  if (/not a database|malformed/i.test(said)) return new Unreadable(NOT_DATABASE);
  const unreadable = new Unreadable('Could not read this database.', true);
  unreadable.closed = /unable to open database/i.test(said);
  return unreadable;
}

function sqlite(run, target, sql, timeout) {
  const args = ['-batch', '-init', '/dev/null', '-readonly', '-safe', '-json', '-cmd', '.timeout 1500', target, sql];
  return new Promise((resolve, reject) => {
    run(SQLITE, args, { timeout, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT }, (error, stdout, stderr) => {
      if (error) return reject(failure(error, stderr));
      // no output at all is how the shell writes no rows
      resolve(String(stdout).trim() ? JSON.parse(stdout) : []);
    });
  });
}

/** The first bytes of a regular file; a pipe or a device never blocks the open. */
async function header(file) {
  const handle = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw new Unreadable(NOT_DATABASE);
    const bytes = Buffer.alloc(20);
    await handle.read(bytes, 0, bytes.length, 0);
    return bytes;
  } finally {
    await handle.close();
  }
}

/**
 * A query function for one database. A database left in WAL mode with no -wal file can't be opened read-only: only then
 * it is read as a file that does not change. With a -wal file that would hide its newest rows.
 */
async function opened(file, run) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || filePreviewKind(file) !== 'database')
    throw new Error('Choose a local database.');
  const bytes = await header(file);
  if (bytes.toString('latin1', 0, 16) !== HEADER) throw new Unreadable(NOT_DATABASE);
  const wal = bytes[18] === 2 || bytes[19] === 2;
  let target = file;
  return async (sql, timeout = TIMEOUT_MS) => {
    try {
      return await sqlite(run, target, sql, timeout);
    } catch (error) {
      if (!error.closed || !wal || target !== file) throw error;
      if (existsSync(`${file}-wal`)) throw error;
      target = `${pathToFileURL(file).href}?immutable=1`;
      return sqlite(run, target, sql, timeout);
    }
  };
}

const TABLES = `SELECT name FROM pragma_table_list WHERE schema='main' AND type IN ('table','view','virtual') AND substr(name,1,7)<>'sqlite_' ORDER BY name LIMIT ${MAX_TABLES}`;

async function page(query, table, offset) {
  const info = await query(
    `SELECT name FROM pragma_table_xinfo(${literal(table)},'main') WHERE hidden<>1 ORDER BY cid LIMIT ${MAX_COLUMNS}`,
  );
  const columns = info.map((column) => column.name).filter((name) => !name.includes('\0'));
  const cells = columns.map((name, index) => {
    const column = identifier(name);
    return `CASE WHEN typeof(${column})='blob' THEN 'BLOB ('||length(${column})||' bytes)' ELSE substr(CAST(${column} AS TEXT),1,${MAX_CELL}) END AS c${index}`;
  });
  const select = (from) => query(`SELECT ${cells.join(',')} FROM main.${identifier(table)} LIMIT ${PAGE + 1} OFFSET ${from}`);
  let found = await select(offset);
  // the rows the page showed are gone: start over
  if (!found.length && offset) {
    offset = 0;
    found = await select(0);
  }
  // counting a large table can take long: the page shows without the total
  const total = await query(`SELECT count(*) AS n FROM main.${identifier(table)}`, COUNT_TIMEOUT_MS).then(
    (rows) => rows[0].n,
    () => null,
  );
  return {
    columns,
    rows: found.slice(0, PAGE).map((row) => columns.map((_name, index) => row[`c${index}`])),
    offset,
    total,
    more: found.length > PAGE,
  };
}

/** One page of one table, with the table names. A name is only ever one the database listed. */
async function readDatabase(file, request, { run = execFile } = {}) {
  /** @type {{tables: string[], table: string | null, columns: string[], rows: (string | null)[][], offset: number, total: number | null, more: boolean}} */
  const result = { tables: [], table: null, columns: [], rows: [], offset: 0, total: null, more: false };
  try {
    const query = await opened(file, run);
    result.tables = (await query(TABLES)).map((row) => row.name).filter((name) => !name.includes('\0'));
    const found = result.tables.includes(request?.table);
    result.table = found ? request.table : (result.tables[0] ?? null);
    if (result.table === null) return result;
    const offset = found && Number.isSafeInteger(request.offset) && request.offset > 0 ? request.offset : 0;
    return { ...result, ...(await page(query, result.table, offset)) };
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return { ...result, error: { message: error.message, retry: error.retry } };
  }
}

module.exports = { readDatabase };
