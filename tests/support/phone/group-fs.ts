// expo-file-system over a real temporary folder, for the App Group stores: Directory, File and Paths.appleSharedContainers as far as they use them.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const at = (parts: unknown[]) => join(...parts.map((p) => (typeof p === 'string' ? p : (p as { path: string }).path)));

export class Directory {
  path: string;
  constructor(...parts: unknown[]) {
    this.path = at(parts);
  }
  get name() {
    return basename(this.path);
  }
  get exists() {
    return existsSync(this.path) && statSync(this.path).isDirectory();
  }
  list() {
    return readdirSync(this.path, { withFileTypes: true }).map((e) =>
      e.isDirectory() ? new Directory(this.path, e.name) : new File(this.path, e.name),
    );
  }
  delete() {
    rmSync(this.path, { recursive: true });
  }
}

export class File {
  path: string;
  constructor(...parts: unknown[]) {
    this.path = at(parts);
  }
  get name() {
    return basename(this.path);
  }
  get exists() {
    return existsSync(this.path) && statSync(this.path).isFile();
  }
  async text() {
    return readFileSync(this.path, 'utf8');
  }
  async base64() {
    return readFileSync(this.path).toString('base64');
  }
  async write(value: string) {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, value);
  }
  delete() {
    rmSync(this.path);
  }
}

export const containers: Record<string, Directory> = {};
export const Paths = {
  get appleSharedContainers() {
    return containers;
  },
};
