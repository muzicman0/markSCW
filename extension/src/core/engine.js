// The sync engine: one per browser. It needs three things from outside:
//   storage: a storage adapter (see src/storage/memory.js for the interface)
//   kv:      { get(key), set(key, value) } for this browser's own data (extension storage)
//   browser: a bookmarks adapter (see test/helpers/fake-browser.js for the interface)
//
// Layout in storage:
//   vault.json                       salt + check value (not secret)
//   devices/<id>/device.enc          which browser this is, when it joined
//   devices/<id>/log-000001.enc      this device's changes, written once, never edited
//   devices/<id>/seen.enc            how far this device has read everyone else's logs
//   devices/<id>/snap-<stamp>.enc    a full copy of the state, so old logs can be removed
// Each device writes only inside its own folder.

import { Clock, stampTime } from './hlc.js';
import { State } from './state.js';
import { materialize } from './tree.js';
import { diffLocal } from './diff.js';
import { applyTree } from './apply.js';
import { matchForJoin } from './join.js';
import { createVault, openVault, seal, unseal } from './crypto.js';
import { SyncError, isStorageError } from './errors.js';

const DAY = 24 * 60 * 60 * 1000;
const te = new TextEncoder();
const td = new TextDecoder();

export const DEFAULT_OPTIONS = {
  compactAfterLogs: 200, // write a snapshot after this many own logs
  trimEveryMs: 60 * 60 * 1000, // how often to try removing own logs others have read
  activeDays: 90, // devices unseen this long no longer hold back log removal
  tombstoneDays: 180, // deleted items are remembered this long
  rejoinAfterDays: 150, // a device away this long must rejoin (before tombstones are forgotten)
  iterations: undefined, // PBKDF2 iterations for a new vault (default in crypto.js)
};

const logName = (n) => `log-${String(n).padStart(6, '0')}.enc`;
const LOG_RE = /^log-(\d+)\.enc$/;
const SNAP_RE = /^snap-(.+)\.enc$/;

function randomDeviceId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => (b % 36).toString(36)).join('');
}

export class Engine {
  constructor({ storage, kv, browser, now = () => Date.now(), newId = () => crypto.randomUUID(), options = {} }) {
    this.storage = storage;
    this.kv = kv;
    this.browser = browser;
    this.now = now;
    this.newId = newId;
    this.opt = { ...DEFAULT_OPTIONS, ...options };
    this.key = null;
    this.queue = Promise.resolve();
    this.applying = false;
    this.notes = [];
  }

  // Run one operation at a time.
  #exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async hasVault() {
    return (await this.storage.read('vault.json')) !== null;
  }

  // Unlock with the passphrase. With create: true, makes a new sync if the storage has none.
  async open(passphrase, { create = false, key = null } = {}) {
    if (key) {
      this.key = key;
    } else {
      const raw = await this.storage.read('vault.json');
      if (!raw) {
        if (!create) throw new SyncError('NO_SYNC', 'No markSCW sync in this storage yet.');
        const made = await createVault(passphrase, { iterations: this.opt.iterations });
        await this.storage.write('vault.json', te.encode(JSON.stringify(made.vault, null, 2)));
        this.key = made.key;
      } else {
        this.key = await openVault(JSON.parse(td.decode(raw)), passphrase);
      }
    }
    await this.#load();
    return this;
  }

  get joined() {
    return this.isJoined;
  }

  async #load() {
    const l = (await this.kv.get('local')) ?? {};
    this.deviceId = l.deviceId ?? randomDeviceId();
    this.clock = new Clock(this.deviceId, { now: this.now, last: l.clock });
    this.state = new State(l.state);
    this.idMap = new Map(l.idMap ?? []);
    this.shadow = new Map(l.shadow ?? []);
    this.read = l.read ?? {};
    this.seq = l.seq ?? 0;
    this.floor = l.floor ?? 1;
    this.snapSeq = l.snapSeq ?? 0;
    this.trimAt = l.trimAt ?? 0;
    this.outbox = l.outbox ?? [];
    this.isJoined = l.joined ?? false;
    this.lastSync = l.lastSync ?? null;
    this.seenWritten = l.seenWritten ?? null;
    if (!l.deviceId) await this.#save();
  }

  async #save() {
    await this.kv.set('local', {
      deviceId: this.deviceId,
      clock: this.clock.last,
      state: this.state.toJSON(),
      idMap: [...this.idMap],
      shadow: [...this.shadow],
      read: this.read,
      seq: this.seq,
      floor: this.floor,
      snapSeq: this.snapSeq,
      trimAt: this.trimAt,
      outbox: this.outbox,
      joined: this.isJoined,
      lastSync: this.lastSync,
      seenWritten: this.seenWritten,
    });
  }

  #dir(id = this.deviceId) {
    return `devices/${id}`;
  }

  async #readEnc(path) {
    const bytes = await this.storage.read(path);
    return bytes ? unseal(this.key, path, bytes) : null;
  }

  async #writeEnc(path, obj) {
    await this.storage.write(path, await seal(this.key, path, obj));
  }

  // Link this browser's bookmarks to the synced copy (section 6 of PLAN.md) and sync.
  join() {
    return this.#exclusive(async () => {
      await this.#pull();
      const L = await this.browser.readTree();
      const D = materialize(this.state, this.browser.caps);
      const { idMap, shadow } = matchForJoin(L, D, this.state);
      this.idMap = idMap;
      this.shadow = shadow;
      this.isJoined = true;
      this.lastSync = this.now();
      await this.#writeEnc(`${this.#dir()}/device.enc`, { browser: this.browser.info ?? {}, joined: this.now() });
      await this.#save();
      return this.#sync();
    });
  }

  sync() {
    return this.#exclusive(() => this.#sync());
  }

  async #sync() {
    if (!this.isJoined) throw new SyncError('NOT_JOINED', 'This browser hasn\'t joined the sync yet.');
    if (this.lastSync !== null && this.now() - this.lastSync > this.opt.rejoinAfterDays * DAY) {
      this.isJoined = false;
      this.idMap = new Map();
      this.shadow = new Map();
      await this.#save();
      throw new SyncError('REJOIN_NEEDED', 'This browser has been away too long and must rejoin.');
    }

    let storageError = null;
    const guard = async (fn) => {
      if (storageError) return;
      try {
        await fn();
      } catch (e) {
        if (!isStorageError(e)) throw e;
        storageError = e;
      }
    };

    await guard(() => this.#pull());

    const L = await this.browser.readTree();
    const ops = diffLocal({ L, idMap: this.idMap, shadow: this.shadow, state: this.state, clock: this.clock, newId: this.newId });
    for (const op of ops) this.state.apply(op);
    this.outbox.push(...ops);
    await this.#save();
    await guard(() => this.#flush());

    const D = materialize(this.state, this.browser.caps);
    this.applying = true;
    let result;
    try {
      result = await applyTree({ L, D, idMap: this.idMap, browser: this.browser });
    } finally {
      this.applying = false;
    }
    this.shadow = result.shadow;
    this.notes = D.notes;

    if (!storageError) this.lastSync = this.now();
    await guard(() => this.#writeSeen());
    await guard(() => this.#maybeCompact(D));
    await this.#save();
    if (storageError) throw storageError;
    return { sent: ops.length, applied: result.changes, failures: result.failures, notes: D.notes };
  }

  async #flush() {
    if (!this.outbox.length) return;
    const n = this.seq + 1;
    await this.#writeEnc(`${this.#dir()}/${logName(n)}`, { c: this.clock.last, ops: this.outbox });
    this.seq = n;
    this.outbox = [];
    await this.#save();
  }

  async #otherDevices() {
    return (await this.storage.list('devices')).filter((e) => e.dir && e.name !== this.deviceId).map((e) => e.name);
  }

  async #pull() {
    const devices = await this.#otherDevices();
    if (devices.length && !Object.keys(this.read).length) await this.#loadSnapshots(devices);
    for (const d of devices) {
      const nums = (await this.storage.list(this.#dir(d)))
        .map((e) => LOG_RE.exec(e.name))
        .filter(Boolean)
        .map((m) => Number(m[1]))
        .sort((a, b) => a - b);
      let r = this.read[d] ?? 0;
      const pending = nums.filter((n) => n > r);
      if (pending.length && pending[0] > r + 1) {
        // Logs this device hasn't read were already removed: a snapshot covers them.
        await this.#loadSnapshots(devices);
        r = this.read[d] ?? 0;
      }
      for (const n of nums) {
        if (n <= r) continue;
        if (n !== r + 1) break; // a gap: a cloud sync app hasn't delivered it yet; try next time
        const batch = await this.#readEnc(`${this.#dir(d)}/${logName(n)}`);
        if (!batch) break;
        for (const op of batch.ops) this.state.apply(op);
        this.clock.observe(batch.c);
        r = n;
      }
      this.read[d] = r;
    }
  }

  async #loadSnapshots(devices) {
    for (const d of devices) {
      const snaps = (await this.storage.list(this.#dir(d))).map((e) => SNAP_RE.exec(e.name)).filter(Boolean).map((m) => m[0]).sort();
      const newest = snaps.at(-1);
      if (!newest) continue;
      const snap = await this.#readEnc(`${this.#dir(d)}/${newest}`);
      if (!snap) continue;
      this.state.merge(snap.state);
      this.clock.observe(snap.c);
      for (const [dev, n] of Object.entries(snap.coverage)) {
        if (dev !== this.deviceId && n > (this.read[dev] ?? 0)) this.read[dev] = n;
      }
    }
  }

  async #writeSeen() {
    const key = JSON.stringify(this.read);
    if (this.seenWritten?.key === key && this.now() - this.seenWritten.at < DAY) return;
    await this.#writeEnc(`${this.#dir()}/seen.enc`, { read: this.read, at: this.now() });
    this.seenWritten = { key, at: this.now() };
  }

  async #maybeCompact(D) {
    const now = this.now();
    const mine = this.#dir();
    let wrote = false;
    if (this.seq - this.snapSeq >= this.opt.compactAfterLogs) {
      this.state.gc(now - this.opt.tombstoneDays * DAY, new Set(D.nodes.keys()), stampTime);
      const stamp = this.clock.tick();
      const oldSnaps = (await this.storage.list(mine)).map((e) => e.name).filter((n) => SNAP_RE.test(n));
      await this.#writeEnc(`${mine}/snap-${stamp}.enc`, {
        c: stamp,
        state: this.state.toJSON(),
        coverage: { ...this.read, [this.deviceId]: this.seq },
      });
      for (const name of oldSnaps) await this.storage.remove(`${mine}/${name}`);
      this.snapSeq = this.seq;
      wrote = true;
    }
    if (this.floor > this.snapSeq || (!wrote && now - this.trimAt < this.opt.trimEveryMs)) return;
    this.trimAt = now;

    // Own logs can go once every active device has read them; the snapshot covers them for anyone
    // who joins later or comes back after being away.
    let bound = this.snapSeq;
    for (const d of await this.#otherDevices()) {
      const seen = await this.#readEnc(`${this.#dir(d)}/seen.enc`);
      if (seen) {
        if (now - seen.at > this.opt.activeDays * DAY) continue;
        bound = Math.min(bound, seen.read[this.deviceId] ?? 0);
      } else {
        const info = await this.#readEnc(`${this.#dir(d)}/device.enc`);
        if (info && now - info.joined > this.opt.activeDays * DAY) continue;
        bound = 0;
      }
    }
    for (let n = this.floor; n <= bound; n++) await this.storage.remove(`${mine}/${logName(n)}`);
    if (bound >= this.floor) this.floor = bound + 1;
  }
}
