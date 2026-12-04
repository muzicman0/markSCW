// Joining a browser that already has bookmarks: link each local item to the synced item it matches,
// so nothing is created twice. Unmatched local items are added to the sync by the next sync's diff;
// unmatched synced items are added to the browser by the next apply. Nothing is deleted.
//
// Matching, repeated until nothing new matches:
//   1. Same place: folders by title, bookmarks by address and title, then by address, separators in
//      order, within folders already matched (starting from the roots).
//   2. Bookmarks by address anywhere (a bookmark moved in one browser); preferring the same folder,
//      then the same title. Several copies are paired one to one; leftovers stay separate.
//   3. Folders by a name that's unique on both sides.
//   4. Folders by contents, only when 1-3 find nothing more: a local folder whose matched items
//      mostly sit in one synced folder is that folder, renamed or moved. Resting on one item alone,
//      the name or the place must agree too.
//   5. Then the same again against items deleted in the sync: a browser that was out of date still
//      has them. Each is brought back as the same item (not a new one), so two out-of-date browsers
//      joining can't bring back two copies.
// Where a matched item differs, the synced version wins: the shadow records this browser's current
// values, so the next diff sees no local change and the apply sets the synced one.
// (Stage 2 adds address normalization, import folders and starter bookmarks.)

import { ROOT_KEYS, rootId, isRootId, VIRTUAL_ROOT_TITLES } from './tree.js';
import { childrenByParent } from './local.js';
import { comparePos } from './position.js';

// Items in the state but not in the shown tree (deleted), as tree nodes.
function ghostsOf(state, D) {
  const nodes = new Map();
  const children = new Map();
  for (const [id, it] of state?.items ?? []) {
    if (D.nodes.has(id) || !it.kind || !it.loc) continue;
    const node = { id, parent: it.loc.v.p, kind: it.kind.v, title: it.title?.v ?? '', url: it.url?.v, pos: it.loc.v.i };
    nodes.set(id, node);
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  for (const list of children.values()) list.sort(comparePos);
  return { nodes, children };
}

export function matchForJoin(L, D, state = null) {
  const idMap = new Map();
  const linkedRemote = new Set();
  const kids = childrenByParent(L);
  const parentKey = new Map(); // local root / stand-in folder -> root id
  for (const [key, lid] of Object.entries(L.roots)) parentKey.set(lid, rootId(key));

  // Stand-in folders for roots this browser lacks, left by an earlier install.
  for (const key of ROOT_KEYS) {
    if (L.roots[key] || !L.roots.other) continue;
    const standIn = (kids.get(L.roots.other) ?? []).find(
      (n) => n.kind === 'folder' && n.title === VIRTUAL_ROOT_TITLES[key] && !parentKey.has(n.localId),
    );
    if (standIn) {
      idMap.set(standIn.localId, rootId(key));
      parentKey.set(standIn.localId, rootId(key));
    }
  }

  const locals = [...L.nodes.values()].filter((n) => !parentKey.has(n.localId));
  let T = D; // the tree matched against: the shown tree, then the deleted items
  let remotes = [...D.nodes.values()];
  const ghostLinked = new Set();
  const mapped = (lid) => parentKey.get(lid) ?? idMap.get(lid);
  const link = (n, r) => {
    idMap.set(n.localId, r.id);
    linkedRemote.add(r.id);
    if (T !== D) ghostLinked.add(r.id);
  };
  const free = (n) => !idMap.has(n.localId);
  const freeR = (r) => !linkedRemote.has(r.id);

  // 1. Same place.
  const samePlace = () => {
    let added = 0;
    for (const [plid, pid] of [...idMap, ...parentKey].map(([lid]) => [lid, mapped(lid)])) {
      const ls = (kids.get(plid) ?? []).filter((n) => free(n) && !parentKey.has(n.localId));
      if (!ls.length) continue;
      const rs = (T.children.get(pid) ?? []).filter(freeR);
      const pass = (test) => {
        for (const n of ls) {
          if (!free(n)) continue;
          const r = rs.find((r) => freeR(r) && r.kind === n.kind && test(n, r));
          if (r) {
            link(n, r);
            added++;
          }
        }
      };
      pass((n, r) => n.kind === 'folder' && n.title === r.title);
      pass((n, r) => n.kind === 'bookmark' && n.url === r.url && n.title === r.title);
      pass((n, r) => n.kind === 'bookmark' && n.url === r.url);
      pass((n) => n.kind === 'separator');
    }
    return added;
  };

  // 2. Bookmarks by address anywhere.
  const byAddress = () => {
    let added = 0;
    const want = new Map();
    for (const r of remotes) {
      if (r.kind !== 'bookmark' || !freeR(r)) continue;
      if (!want.has(r.url)) want.set(r.url, []);
      want.get(r.url).push(r);
    }
    for (const n of locals) {
      if (n.kind !== 'bookmark' || !free(n) || !want.has(n.url)) continue;
      const score = (r) => (mapped(n.parent) === r.parent ? 2 : 0) + (n.title === r.title ? 1 : 0);
      const best = want.get(n.url).filter(freeR).sort((a, b) => score(b) - score(a))[0];
      if (best) {
        link(n, best);
        added++;
      }
    }
    return added;
  };

  // 3. Folders by contents.
  const byContents = () => {
    let added = 0;
    for (const n of locals) {
      if (n.kind !== 'folder' || !free(n)) continue;
      const votes = new Map();
      let linked = 0;
      for (const c of kids.get(n.localId) ?? []) {
        const r = T.nodes.get(idMap.get(c.localId));
        if (!r) continue;
        linked++;
        votes.set(r.parent, (votes.get(r.parent) ?? 0) + 1);
      }
      let best = null;
      let count = 0;
      for (const [rid, v] of votes) {
        const r = T.nodes.get(rid);
        if (r && !isRootId(rid) && freeR(r) && v > count) {
          best = r;
          count = v;
        }
      }
      // One matched item is weak evidence: then the name or the place must agree as well.
      const agrees = best && (best.title === n.title || mapped(n.parent) === best.parent);
      if (best && count * 2 >= linked && (count >= 2 || agrees)) {
        link(n, best);
        added++;
      }
    }
    return added;
  };

  // 4. Folders by a name unique on both sides.
  const byUniqueName = () => {
    let added = 0;
    const tally = (list) => {
      const m = new Map();
      for (const x of list) m.set(x.title, (m.get(x.title) ?? 0) + 1);
      return m;
    };
    const lf = locals.filter((n) => n.kind === 'folder' && free(n));
    const rf = remotes.filter((r) => r.kind === 'folder' && freeR(r));
    const lc = tally(lf);
    const rc = tally(rf);
    for (const n of lf) {
      if (lc.get(n.title) !== 1 || rc.get(n.title) !== 1) continue;
      link(n, rf.find((r) => r.title === n.title));
      added++;
    }
    return added;
  };

  const rounds = () => {
    // Contents is the weakest signal: use it only when the stronger rules have nothing more.
    for (;;) {
      if (samePlace() + byAddress() + byUniqueName() > 0) continue;
      if (byContents() > 0) continue;
      break;
    }
  };
  rounds();
  if (state) {
    T = ghostsOf(state, D);
    remotes = [...T.nodes.values()];
    rounds();
  }

  // Shadow: this browser's current values for every linked item. A linked item inside an unlinked
  // (new) folder gets no parent, so the next diff records its move into that folder.
  const shadow = new Map();
  for (const [plid, list] of kids) {
    const pid = mapped(plid) ?? null;
    let order = 0;
    for (const n of list) {
      const id = idMap.get(n.localId);
      if (!id || isRootId(id) || ghostLinked.has(id)) continue; // brought back: the diff states it again
      shadow.set(id, {
        parent: pid,
        kind: n.kind,
        title: n.kind === 'separator' ? '' : (n.title ?? ''),
        url: n.kind === 'bookmark' ? (n.url ?? '') : undefined,
        order: order++,
      });
    }
  }
  return { idMap, shadow };
}
