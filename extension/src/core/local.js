// Helpers for a browser's local tree as the browser adapter reports it:
//   { roots: { toolbar: localId, other: localId, ... },
//     nodes: Map localId -> { localId, parent, index, kind, title, url } }
// Only nodes under the synced roots are included.

export function childrenByParent(L) {
  const kids = new Map();
  for (const lid of Object.values(L.roots)) kids.set(lid, []);
  for (const n of L.nodes.values()) {
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n);
  }
  for (const list of kids.values()) list.sort((a, b) => a.index - b.index);
  return kids;
}

// Indices (into seq) of a longest strictly increasing subsequence.
export function longestIncreasing(seq) {
  const tails = [];
  const prev = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = prev[i]) out.push(i);
  return new Set(out);
}
