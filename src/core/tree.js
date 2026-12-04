// Turns the synced state into the tree every browser should show.

import { comparePos } from './position.js';

export const ROOT_KEYS = ['toolbar', 'other', 'menu', 'mobile'];
export const rootId = (key) => `root:${key}`;
export const isRootId = (id) => typeof id === 'string' && id.startsWith('root:');

// Browsers without a Menu or Mobile root (Chromium) show those as folders inside Other.
export const VIRTUAL_ROOT_TITLES = { menu: 'Bookmarks Menu', mobile: 'Mobile bookmarks' };

const ROOT_IDS = new Set(ROOT_KEYS.map(rootId));

// Returns { nodes: Map id -> node, children: Map parentId -> [node] (sorted), notes: [...] }.
// node = { id, parent, kind, title, url, pos }.
export function materialize(state, { separators = true } = {}) {
  const notes = [];
  const candidates = new Map();
  for (const [id, item] of state.items) if (item.kind && item.loc) candidates.set(id, item);

  // Parent of each item; a parent that isn't a folder counts as Other.
  const parentOf = new Map();
  for (const [id, item] of candidates) {
    let p = item.loc.v.p;
    if (!ROOT_IDS.has(p) && candidates.has(p) && candidates.get(p).kind.v !== 'folder') p = rootId('other');
    parentOf.set(id, p);
  }

  // Two devices moving folders into each other can make a loop. In each loop, the most recent move
  // is overridden: that folder goes to Other. Every device picks the same one.
  const color = new Map();
  for (const start of candidates.keys()) {
    if (color.has(start)) continue;
    const path = [];
    let cur = start;
    while (candidates.has(cur) && !color.has(cur)) {
      color.set(cur, 1);
      path.push(cur);
      cur = parentOf.get(cur);
    }
    if (candidates.has(cur) && color.get(cur) === 1) {
      const loop = path.slice(path.indexOf(cur));
      const victim = loop.reduce((a, b) => (candidates.get(b).loc.c > candidates.get(a).loc.c ? b : a));
      parentOf.set(victim, rootId('other'));
      notes.push({ type: 'loop-broken', id: victim });
    }
    for (const id of path) color.set(id, 2);
  }

  // An item is shown if it isn't deleted and its folders lead to a root. A deleted folder that still
  // holds a shown item is shown too (restored) so the item has somewhere to be.
  const reach = new Map();
  const reachable = (id) => {
    const chain = [];
    let cur = id;
    while (!reach.has(cur)) {
      if (ROOT_IDS.has(cur)) { reach.set(cur, true); break; }
      if (!candidates.has(cur)) { reach.set(cur, false); break; }
      chain.push(cur);
      cur = parentOf.get(cur);
    }
    const r = reach.get(cur);
    for (const c of chain) reach.set(c, r);
    return r;
  };

  const shown = new Set();
  for (const [id, item] of candidates) {
    if (state.isDeleted(item) || !reachable(id)) continue;
    shown.add(id);
    let p = parentOf.get(id);
    while (!ROOT_IDS.has(p) && !shown.has(p)) {
      shown.add(p);
      if (state.isDeleted(candidates.get(p))) notes.push({ type: 'folder-restored', id: p });
      p = parentOf.get(p);
    }
  }

  const nodes = new Map();
  const children = new Map();
  for (const id of shown) {
    const item = candidates.get(id);
    const kind = item.kind.v;
    if (kind === 'separator' && !separators) continue;
    const node = {
      id,
      parent: parentOf.get(id),
      kind,
      title: kind === 'separator' ? '' : (item.title?.v ?? ''),
      url: kind === 'bookmark' ? (item.url?.v ?? '') : undefined,
      pos: parentOf.get(id) === item.loc.v.p ? item.loc.v.i : '~',
    };
    nodes.set(id, node);
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  for (const list of children.values()) list.sort(comparePos);
  return { nodes, children, notes };
}
