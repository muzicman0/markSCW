// An in-memory browser bookmark tree, with the same adapter interface the real extension provides:
//   caps: { roots: [...], separators: boolean }, info: {...}
//   readTree() -> { roots: { key: localId }, nodes: Map localId -> { localId, parent, index, kind, title, url } }
//   create({ parent, index, kind, title, url }) -> localId
//   update(localId, { title?, url? })
//   move(localId, { parent, index })   index = the item's final position in the new parent
//   remove(localId)                     a bookmark, separator or empty folder
// Flavours: 'chromium' (Bookmarks bar + Other only, numeric IDs, no separators) and 'firefox'
// (four roots with fixed IDs, separators allowed).

export class FakeBrowser {
  constructor(flavor = 'chromium') {
    this.flavor = flavor;
    this.next = 100;
    this.nodes = new Map();
    this.kids = new Map();
    this.roots =
      flavor === 'firefox'
        ? { menu: 'menu________', toolbar: 'toolbar_____', other: 'unfiled_____', mobile: 'mobile______' }
        : { toolbar: '1', other: '2' };
    for (const lid of Object.values(this.roots)) this.kids.set(lid, []);
    this.caps = { roots: Object.keys(this.roots), separators: flavor === 'firefox' };
    this.info = { family: flavor };
    this.calls = 0;
  }

  #newId() {
    const n = this.next++;
    return this.flavor === 'firefox' ? `f${n.toString(36).padStart(11, '0')}` : String(n);
  }

  isFolder(lid) {
    return this.kids.has(lid);
  }

  async readTree() {
    const nodes = new Map();
    const walk = (p) => {
      this.kids.get(p).forEach((lid, index) => {
        const n = this.nodes.get(lid);
        nodes.set(lid, { localId: lid, parent: p, index, kind: n.kind, title: n.title, url: n.url });
        if (n.kind === 'folder') walk(lid);
      });
    };
    for (const lid of Object.values(this.roots)) walk(lid);
    return { roots: { ...this.roots }, nodes };
  }

  async create({ parent, index, kind, title = '', url }) {
    this.calls++;
    if (kind === 'separator' && !this.caps.separators) throw new Error('separators not supported');
    if (!this.kids.has(parent)) throw new Error(`no folder ${parent}`);
    const lid = this.#newId();
    this.nodes.set(lid, {
      kind,
      title: kind === 'separator' ? '' : title,
      url: kind === 'bookmark' ? url : undefined,
      parent,
    });
    if (kind === 'folder') this.kids.set(lid, []);
    const arr = this.kids.get(parent);
    arr.splice(Math.min(index ?? arr.length, arr.length), 0, lid);
    return lid;
  }

  async update(lid, { title, url }) {
    this.calls++;
    const n = this.nodes.get(lid);
    if (!n) throw new Error(`no node ${lid}`);
    if (title !== undefined) n.title = title;
    if (url !== undefined) n.url = url;
  }

  async move(lid, { parent, index }) {
    this.calls++;
    const n = this.nodes.get(lid);
    if (!n) throw new Error(`no node ${lid}`);
    for (let p = parent; p; p = this.nodes.get(p)?.parent) if (p === lid) throw new Error('move into itself');
    const old = this.kids.get(n.parent);
    old.splice(old.indexOf(lid), 1);
    const arr = this.kids.get(parent);
    arr.splice(Math.min(index, arr.length), 0, lid);
    n.parent = parent;
  }

  async remove(lid) {
    this.calls++;
    const n = this.nodes.get(lid);
    if (!n) throw new Error(`no node ${lid}`);
    if (this.kids.get(lid)?.length) throw new Error('folder not empty');
    const arr = this.kids.get(n.parent);
    arr.splice(arr.indexOf(lid), 1);
    this.nodes.delete(lid);
    this.kids.delete(lid);
  }

  // A user action, not used by the engine.
  async removeTree(lid) {
    for (const k of [...(this.kids.get(lid) ?? [])]) await this.removeTree(k);
    await this.remove(lid);
  }

  // Convenience for tests: build a tree from a spec like
  //   { toolbar: [{ t: 'News', c: [{ t: 'BBC', u: 'https://bbc.co.uk' }] }, { sep: true }] }
  async load(spec) {
    const add = async (parent, items) => {
      for (const it of items) {
        if (it.sep) await this.create({ parent, kind: 'separator' });
        else if (it.c) await add(await this.create({ parent, kind: 'folder', title: it.t }), it.c);
        else await this.create({ parent, kind: 'bookmark', title: it.t, url: it.u });
      }
    };
    for (const [key, items] of Object.entries(spec)) await add(this.roots[key], items);
    return this;
  }
}

export class MemoryKV {
  constructor() {
    this.data = new Map();
  }
  async get(key) {
    const v = this.data.get(key);
    return v === undefined ? undefined : structuredClone(v);
  }
  async set(key, value) {
    this.data.set(key, structuredClone(value));
  }
}

// The tree as the user sees it, comparable across browser families: stand-in folders for missing
// roots are shown as those roots; separators are left out (Chromium can't show them).
export function canonical(browser, idMap) {
  const roots = { toolbar: [], other: [], menu: [], mobile: [] };
  const standIns = new Map();
  for (const [lid, id] of idMap ?? []) if (typeof id === 'string' && id.startsWith('root:')) standIns.set(lid, id.slice(5));
  const walk = (p) => {
    const out = [];
    for (const lid of browser.kids.get(p)) {
      const n = browser.nodes.get(lid);
      if (standIns.has(lid)) {
        roots[standIns.get(lid)] = walk(lid);
        continue;
      }
      if (n.kind === 'separator') continue;
      out.push(n.kind === 'folder' ? { t: n.title, c: walk(lid) } : { t: n.title, u: n.url });
    }
    return out;
  };
  for (const [key, lid] of Object.entries(browser.roots)) roots[key] = walk(lid);
  return roots;
}

// Every title in the tree (for duplicate checks).
export function allTitles(browser) {
  return [...browser.nodes.values()].filter((n) => n.kind !== 'separator').map((n) => n.title);
}
