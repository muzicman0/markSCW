// In-memory storage, for tests. Several views can share one set of files, each with its own
// "offline" switch, to act as several browsers using one cloud folder.
//
// Storage adapter interface (every adapter implements these; paths use '/'):
//   list(dir)          -> [{ name, dir: boolean }]   ([] if the folder doesn't exist)
//   read(path)         -> Uint8Array | null          (null if the file doesn't exist)
//   write(path, bytes) -> creates folders as needed; replaces the file whole
//   remove(path)       -> no error if already gone

import { SyncError } from '../core/errors.js';

export class MemoryStorage {
  constructor(files = new Map()) {
    this.files = files;
    this.offline = false;
  }

  view() {
    return new MemoryStorage(this.files);
  }

  #check() {
    if (this.offline) throw new SyncError('OFFLINE', 'Storage unreachable');
  }

  async list(dir) {
    this.#check();
    const prefix = dir ? `${dir.replace(/\/$/, '')}/` : '';
    const seen = new Map();
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const name = rest.split('/')[0];
      seen.set(name, seen.get(name) || rest.includes('/'));
    }
    return [...seen].map(([name, dir]) => ({ name, dir }));
  }

  async read(path) {
    this.#check();
    const v = this.files.get(path);
    return v ? v.slice() : null;
  }

  async write(path, bytes) {
    this.#check();
    this.files.set(path, Uint8Array.from(bytes));
  }

  async remove(path) {
    this.#check();
    this.files.delete(path);
  }
}
