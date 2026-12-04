// A bot's home folder, ~/.mopilot/bots/<slug>: the files the owner may read and edit. SOUL.md says who the bot is, MEMORY.md what it remembers, memory/ holds topic files and a journal, skills/ its own skills, and AGENTS.md points any agent that opens the folder at both.

const path = require('node:path');
const crypto = require('node:crypto');
const { starterSoul, starterMemory } = require('../../shared/molly/soul.mjs');

/** Where a bot's files are. */
const botFolder = (root, slug) => path.join(root, slug);

const AGENTS = (name) =>
  [
    `# ${name}`,
    '',
    `You are ${name}, a bot that runs in MoPilot. This folder is your home.`,
    '',
    '- SOUL.md says who you are and how you work.',
    '- MEMORY.md holds one lasting fact per line; memory/<topic>.md holds longer notes.',
    '- skills/<name>/SKILL.md holds a skill of your own.',
    '- Items, waits and memory history are in MoPilot, not in this folder: use the bot_ tools.',
  ].join('\n') + '\n';

/**
 * @param {{ fsOps: any, root: string, slug: string, name: string, id: string }} o
 * @returns {{ folder: string, created: boolean }}
 */
function ensureHome({ fsOps, root, slug, name, id }) {
  const folder = botFolder(root, slug);
  const created = !fsOps.existsSync(folder);
  if (created) fsOps.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const writeIfMissing = (file, text) => {
    const at = path.join(folder, file);
    if (!fsOps.existsSync(at)) fsOps.writeFileSync(at, text, { mode: 0o600 });
  };
  writeIfMissing('SOUL.md', starterSoul(name));
  writeIfMissing('MEMORY.md', starterMemory());
  writeIfMissing('AGENTS.md', AGENTS(name));
  for (const dir of ['memory', 'skills']) {
    const at = path.join(folder, dir);
    if (!fsOps.existsSync(at)) fsOps.mkdirSync(at, { recursive: true, mode: 0o700 });
  }
  return { folder, created };
}

/** Writes each skill a template brings into skills/<name>/SKILL.md, leaving one the folder already has. @param {Record<string, string>} skills */
function writeSkills(fsOps, folder, skills) {
  for (const [name, text] of Object.entries(skills)) {
    const dir = path.join(folder, 'skills', name);
    fsOps.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const at = path.join(dir, 'SKILL.md');
    if (!fsOps.existsSync(at)) fsOps.writeFileSync(at, text, { mode: 0o600 });
  }
}

/** A file's text, or null when it is missing or unreadable. */
function readText(fsOps, file) {
  try {
    return fsOps.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Replaces a file whole or not at all: a crash mid-write leaves the old one. */
function writeText(fsOps, file, text) {
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fsOps.writeFileSync(tmp, text, { mode: 0o600 });
  fsOps.renameSync(tmp, file);
}

const readSoul = (fsOps, folder) => readText(fsOps, path.join(folder, 'SOUL.md'));
const readMemory = (fsOps, folder) => readText(fsOps, path.join(folder, 'MEMORY.md'));
const writeSoul = (fsOps, folder, text) => writeText(fsOps, path.join(folder, 'SOUL.md'), String(text ?? ''));
const writeMemory = (fsOps, folder, text) => writeText(fsOps, path.join(folder, 'MEMORY.md'), String(text ?? ''));

module.exports = { botFolder, ensureHome, writeSkills, readText, writeText, readSoul, readMemory, writeSoul, writeMemory, AGENTS };
