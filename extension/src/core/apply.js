// Makes the browser's bookmarks match the synced tree (D), with as few changes as possible.
//
// Order: create missing roots' stand-in folders, then walk D top-down creating, updating and
// moving items, then remove items D no longer has, deepest first. A folder is only removed when
// everything in it is going too, so a bookmark added locally during a sync is never deleted.
// Returns the new shadow: D as it was actually achieved.

import { ROOT_KEYS, rootId, isRootId, VIRTUAL_ROOT_TITLES } from './tree.js';

export async function applyTree({ L, D, idMap, browser }) {
  const caps = browser.caps;
  const info = new Map();
  const kids = new Map();
  for (const lid of Object.values(L.roots)) kids.set(lid, []);
  for (const n of [...L.nodes.values()].sort((a, b) => a.index - b.index)) {
    info.set(n.localId, { ...n });
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n.localId);
    if (n.kind === 'folder' && !kids.has(n.localId)) kids.set(n.localId, []);
  }

  for (const lid of [...idMap.keys()]) if (!info.has(lid)) idMap.delete(lid);
  const lidOf = new Map();
  for (const [lid, id] of idMap) lidOf.set(id, lid);
  for (const [key, lid] of Object.entries(L.roots)) lidOf.set(rootId(key), lid);

  const shadow = new Map();
  const failures = [];
  let changes = 0;

  const place = (lid, parent, index) => {
    const cur = info.get(lid);
    if (cur) {
      const old = kids.get(cur.parent);
      old.splice(old.indexOf(lid), 1);
      cur.parent = parent;
    }
    kids.get(parent).splice(index, 0, lid);
  };

  // Stand-in folders for roots this browser lacks, created only when there's something to show.
  for (const key of ROOT_KEYS) {
    if (L.roots[key] || lidOf.has(rootId(key))) continue;
    if (!D.children.get(rootId(key))?.length) continue;
    const parent = L.roots.other;
    const index = kids.get(parent).length;
    const lid = await browser.create({ parent, index, kind: 'folder', title: VIRTUAL_ROOT_TITLES[key] });
    info.set(lid, { localId: lid, parent, kind: 'folder', title: VIRTUAL_ROOT_TITLES[key] });
    kids.set(lid, []);
    place(lid, parent, index);
    idMap.set(lid, rootId(key));
    lidOf.set(rootId(key), lid);
    changes++;
  }

  const queue = ROOT_KEYS.map(rootId).filter((id) => lidOf.has(id));
  while (queue.length) {
    const pid = queue.shift();
    const plid = lidOf.get(pid);
    const want = (D.children.get(pid) ?? []).filter((c) => caps.separators || c.kind !== 'separator');
    let i = 0;
    for (const c of want) {
      try {
        let lid = lidOf.get(c.id);
        if (!lid) {
          lid = await browser.create({ parent: plid, index: i, kind: c.kind, title: c.title, url: c.url });
          info.set(lid, { localId: lid, parent: null, kind: c.kind, title: c.title, url: c.url });
          if (c.kind === 'folder') kids.set(lid, []);
          kids.get(plid).splice(i, 0, lid);
          info.get(lid).parent = plid;
          idMap.set(lid, c.id);
          lidOf.set(c.id, lid);
          changes++;
        } else {
          const cur = info.get(lid);
          const titleDiffers = c.kind !== 'separator' && (cur.title ?? '') !== c.title;
          const urlDiffers = c.kind === 'bookmark' && (cur.url ?? '') !== c.url;
          if (titleDiffers || urlDiffers) {
            const patch = {};
            if (titleDiffers) patch.title = c.title;
            if (urlDiffers) patch.url = c.url;
            await browser.update(lid, patch);
            Object.assign(cur, patch);
            changes++;
          }
          if (cur.parent !== plid || kids.get(plid).indexOf(lid) !== i) {
            await browser.move(lid, { parent: plid, index: i });
            place(lid, plid, i);
            changes++;
          }
        }
        shadow.set(c.id, { parent: pid, kind: c.kind, title: c.title, url: c.url, order: i });
        i++;
        if (c.kind === 'folder') queue.push(c.id);
      } catch (e) {
        failures.push({ id: c.id, error: String(e?.message ?? e) });
      }
    }
  }

  // Remove what the synced tree no longer has.
  const depth = (lid) => {
    let d = 0;
    for (let p = info.get(lid)?.parent; info.has(p); p = info.get(p).parent) d++;
    return d;
  };
  const gone = new Set(
    [...info.keys()].filter((lid) => {
      const id = idMap.get(lid);
      return id && !isRootId(id) && !D.nodes.has(id);
    }),
  );
  for (const lid of [...gone].sort((a, b) => depth(b) - depth(a))) {
    const node = info.get(lid);
    // Deepest first, so a folder's removable contents are already gone; anything left stays.
    if (node.kind === 'folder' && (kids.get(lid) ?? []).length > 0) continue;
    try {
      await browser.remove(lid);
      const sibs = kids.get(node.parent);
      sibs.splice(sibs.indexOf(lid), 1);
      info.delete(lid);
      idMap.delete(lid);
      changes++;
    } catch (e) {
      failures.push({ id: idMap.get(lid), error: String(e?.message ?? e) });
    }
  }

  return { shadow, failures, changes };
}
