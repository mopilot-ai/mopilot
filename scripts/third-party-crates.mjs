// The Rust crates the shipped native core is built from: names from core/Cargo.lock, licenses and texts from a committed record that `npm run third-party -- --crates` refreshes with cargo, so checking it needs no toolchain.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { byName, noticeFiles } from './third-party-shipped.mjs';

export const LOCK = 'core/Cargo.lock';
export const RECORD = 'docs/licenses/rust-crates.json';

/** The crates the lockfile takes from a registry or a repository (a crate of our own workspace has no source). */
export function lockedCrates(text) {
  return text
    .split(/^\[\[package\]\]$/m)
    .slice(1)
    .map((block) => ({
      name: /^name = "([^"]+)"/m.exec(block)?.[1],
      version: /^version = "([^"]+)"/m.exec(block)?.[1],
      source: /^source = "([^"]+)"/m.exec(block)?.[1],
    }))
    .filter((c) => c.source)
    .map(({ name, version }) => ({ name, version }))
    .sort(byName);
}

const id = (c) => `${c.name}@${c.version}`;

/** The recorded crates, refused when they are not exactly the lockfile's. */
export function recordedCrates(root) {
  const locked = lockedCrates(fs.readFileSync(path.join(root, LOCK), 'utf8'));
  const record = JSON.parse(fs.readFileSync(path.join(root, RECORD), 'utf8'));
  const have = record.crates.map(id).join(' ');
  if (have !== locked.map(id).join(' ')) throw new Error(`${RECORD} is stale; run npm run third-party -- --crates`);
  return record.crates;
}

/** Writes the record from `cargo metadata`, which knows each locked crate's license and the folder its files are in. */
export function refreshCrates(root, exec = execFileSync) {
  const locked = new Set(lockedCrates(fs.readFileSync(path.join(root, LOCK), 'utf8')).map(id));
  const metadata = JSON.parse(
    exec('cargo', ['metadata', '--locked', '--format-version', '1', '--manifest-path', path.join(root, 'core/Cargo.toml')], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const crates = metadata.packages
    .filter((p) => locked.has(id(p)))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? null,
      authors: p.authors,
      files: noticeFiles(path.dirname(p.manifest_path)),
    }))
    .sort(byName);
  if (crates.length !== locked.size) throw new Error(`cargo metadata lists ${crates.length} of the ${locked.size} locked crates`);
  fs.writeFileSync(path.join(root, RECORD), `${JSON.stringify({ crates }, null, 2)}\n`);
  return crates;
}

/** The record's rows as the notices' package entries. */
export const crateEntries = (crates) => crates.map((c) => ({ ...c, carries: c.files.length > 0, author: c.authors.join(', ') }));
