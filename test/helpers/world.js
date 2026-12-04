// A small world for tests: one shared storage folder, a shared fake clock, and browsers that join it.

import { Engine } from '../../extension/src/core/engine.js';
import { MemoryStorage } from '../../extension/src/storage/memory.js';
import { FakeBrowser, MemoryKV, canonical } from './fake-browser.js';

export const PASS = 'correct horse battery staple';
export const DAY = 24 * 60 * 60 * 1000;

export function makeWorld(options = {}) {
  const shared = new MemoryStorage();
  const world = {
    shared,
    time: Date.UTC(2026, 11, 3),
    devices: [],
    tick(ms = 1000) {
      world.time += ms;
    },
    now: () => world.time,
    async device(flavor = 'chromium', { spec, create = false, kv = new MemoryKV(), browser } = {}) {
      const b = browser ?? new FakeBrowser(flavor);
      if (spec) await b.load(spec);
      const storage = shared.view();
      const engine = new Engine({ storage, kv, browser: b, now: world.now, options: { iterations: 1000, ...options } });
      await engine.open(PASS, { create });
      const dev = { browser: b, storage, kv, engine, flavor };
      world.devices.push(dev);
      return dev;
    },
    view(dev) {
      return canonical(dev.browser, dev.engine.idMap);
    },
  };
  return world;
}

// Sync every device a few rounds so everything has been seen everywhere.
export async function settle(world, rounds = 3) {
  for (let r = 0; r < rounds; r++) {
    for (const d of world.devices) {
      world.tick();
      await d.engine.sync();
    }
  }
}
