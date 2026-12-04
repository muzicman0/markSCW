// Finds what the user changed in this browser since the last sync, as operations.
//
// It compares the browser's tree now (L) with the "shadow": what the extension left the browser
// looking like at the end of the last sync, by permanent ID. Comparing against the shadow, rather
// than listening to bookmark events, means the extension's own changes never echo back as new
// ones, and an edit made while a sync is being applied is still noticed next time.

import { keyBetween } from './position.js';
import { rootId, isRootId } from './tree.js';
import { childrenByParent, longestIncreasing } from './local.js';

export function diffLocal({ L, idMap, shadow, state, clock, newId }) {
  const ops = [];
  let stamp = null;
  const c = () => (stamp ??= clock.tick());
  const set = (id, f, v) => ops.push({ id, f, v, c: c() });
  const kids = childrenByParent(L);
  const present = new Set();

  const posOf = (id) => state.items.get(id)?.loc?.v?.i ?? null;

  const visit = (plid, pid) => {
    const list = [];
    for (const n of kids.get(plid) ?? []) {
      let id = idMap.get(n.localId);
      if (isRootId(id)) {
        // A stand-in folder for a root this browser lacks (Chromium's "Bookmarks Menu"): not an
        // item itself; its contents belong to that root.
        visit(n.localId, id);
        continue;
      }
      let fresh = false;
      if (!id) {
        id = newId();
        idMap.set(n.localId, id);
        fresh = true;
      }
      present.add(id);
      const sh = fresh ? null : shadow.get(id);
      let needPos = false;
      if (!sh) {
        // New here, or known but not in the last synced tree (brought back): state every field.
        set(id, 'kind', n.kind);
        if (n.kind !== 'separator') set(id, 'title', n.title ?? '');
        if (n.kind === 'bookmark') set(id, 'url', n.url ?? '');
        needPos = true;
      } else {
        if (n.kind !== 'separator' && (n.title ?? '') !== sh.title) set(id, 'title', n.title ?? '');
        if (n.kind === 'bookmark' && (n.url ?? '') !== sh.url) set(id, 'url', n.url ?? '');
        if (sh.parent !== pid) needPos = true;
      }
      list.push({ id, needPos, order: sh && !needPos ? sh.order : null });
      if (n.kind === 'folder') visit(n.localId, id);
    }

    // Items still in this folder that changed order: keep the longest run that's still in order,
    // and give the rest new positions.
    const fixed = list.map((x, i) => (x.order !== null ? i : -1)).filter((i) => i >= 0);
    const keep = longestIncreasing(fixed.map((i) => list[i].order));
    fixed.forEach((listIndex, k) => {
      if (!keep.has(k)) list[listIndex].needPos = true;
    });

    let prev = null;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (!x.needPos) {
        prev = posOf(x.id);
        continue;
      }
      let next = null;
      for (let j = i + 1; j < list.length; j++) {
        if (!list[j].needPos) {
          next = posOf(list[j].id);
          break;
        }
      }
      if (prev !== null && next !== null && prev >= next) next = null;
      const key = keyBetween(prev, next);
      set(x.id, 'loc', { p: pid, i: key });
      prev = key;
    }
  };

  for (const [key, lid] of Object.entries(L.roots)) visit(lid, rootId(key));

  // Anything synced last time that's gone now was deleted here.
  for (const id of shadow.keys()) {
    if (!present.has(id)) ops.push({ id, f: 'del', seen: state.seenOf(id), c: c() });
  }
  for (const lid of [...idMap.keys()]) if (!L.nodes.has(lid)) idMap.delete(lid);

  return ops;
}
