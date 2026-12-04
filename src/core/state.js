// The synced bookmark state: a map from permanent item ID to per-field "last writer wins" values.
//
// An operation sets one field of one item: {id, f, v, c} where c is a clock stamp. Applying the
// same operations in any order gives the same state, so devices can read each other's logs in
// whatever order they arrive.
//
// Fields: kind ('bookmark' | 'folder' | 'separator', set once), title, url, loc ({p: parent id,
// i: position key}) and del. A delete records the clock of every field the deleting device had
// seen ({id, f: 'del', seen, c}). If any field later turns out to have a change the deleter
// hadn't seen, the edit wins and the item comes back.

export const FIELDS = ['kind', 'title', 'url', 'loc'];

export class State {
  constructor(items = {}) {
    this.items = new Map(Object.entries(items));
  }

  toJSON() {
    return Object.fromEntries(this.items);
  }

  apply(op) {
    let item = this.items.get(op.id);
    if (!item) {
      item = {};
      this.items.set(op.id, item);
    }
    if (op.f === 'del') {
      if (!item.del) {
        item.del = { c: op.c, seen: { ...op.seen } };
      } else {
        if (op.c > item.del.c) item.del.c = op.c;
        for (const [f, c] of Object.entries(op.seen)) {
          if (!(item.del.seen[f] >= c)) item.del.seen[f] = c;
        }
      }
      return;
    }
    const reg = item[op.f];
    if (!reg || op.c > reg.c) item[op.f] = { v: op.v, c: op.c };
  }

  // Merge a whole state (from a snapshot) into this one.
  merge(items) {
    for (const [id, item] of Object.entries(items)) {
      for (const f of FIELDS) if (item[f]) this.apply({ id, f, v: item[f].v, c: item[f].c });
      if (item.del) this.apply({ id, f: 'del', seen: item.del.seen, c: item.del.c });
    }
  }

  isDeleted(item) {
    if (!item?.del) return false;
    return !FIELDS.some((f) => item[f] && item[f].c > (item.del.seen[f] ?? ''));
  }

  // The field clocks a device sees right now: recorded with a delete.
  seenOf(id) {
    const item = this.items.get(id);
    const seen = {};
    for (const f of FIELDS) if (item?.[f]) seen[f] = item[f].c;
    return seen;
  }

  // Drop deleted items whose delete is older than the cutoff, unless still shown (keep).
  gc(cutoffMs, keep, stampTime) {
    for (const [id, item] of this.items) {
      if (this.isDeleted(item) && !keep.has(id) && stampTime(item.del.c) < cutoffMs) this.items.delete(id);
    }
  }
}
