// Random edits on several browsers (Chromium and Firefox flavours), synced at random moments,
// with storage going offline, old logs being compacted, a browser joining late and one being
// reinstalled. At the end every browser must show the same tree, with no duplicates, and a further
// sync must change nothing.

import assert from 'node:assert/strict';
import { makeWorld } from './world.js';
import { MemoryKV } from './fake-browser.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let counter = 0;
const unique = (p) => `${p}${++counter}`;

// User-editable items: everything except stand-in root folders the extension made.
function editable(dev) {
  const standIns = new Set([...dev.engine.idMap].filter(([, id]) => id.startsWith('root:')).map(([lid]) => lid));
  return [...dev.browser.nodes.keys()].filter((lid) => !standIns.has(lid));
}

function folders(dev) {
  return [...Object.values(dev.browser.roots), ...[...dev.browser.nodes.keys()].filter((lid) => dev.browser.isFolder(lid))];
}

async function randomEdit(dev, r, say) {
  const b = dev.browser;
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const items = editable(dev);
  const roll = r();
  const parent = pick(folders(dev));
  const index = Math.floor(r() * ((b.kids.get(parent)?.length ?? 0) + 1));
  if (roll < 0.3 || !items.length) {
    const n = unique('b');
    const lid = await b.create({ parent, index, kind: 'bookmark', title: n, url: `https://example.com/${n}` });
    say(`adds bookmark ${n} (${lid}) in ${parent}`);
  } else if (roll < 0.4) {
    const t = unique('f');
    const lid = await b.create({ parent, index, kind: 'folder', title: t });
    say(`adds folder ${t} (${lid}) in ${parent}`);
  } else if (roll < 0.45 && b.caps.separators) {
    const lid = await b.create({ parent, index, kind: 'separator' });
    say(`adds separator ${lid} in ${parent}`);
  } else if (roll < 0.6) {
    const lid = pick(items);
    if (b.nodes.get(lid).kind !== 'separator') {
      const t = unique('r');
      say(`renames ${b.nodes.get(lid).title} (${lid}) to ${t}`);
      await b.update(lid, { title: t });
    }
  } else if (roll < 0.65) {
    const lid = pick(items);
    if (b.nodes.get(lid).kind === 'bookmark') {
      const u = `https://example.com/${unique('u')}`;
      say(`changes address of ${b.nodes.get(lid).title} (${lid}) to ${u}`);
      await b.update(lid, { url: u });
    }
  } else if (roll < 0.85) {
    const lid = pick(items);
    try {
      await b.move(lid, { parent, index });
      say(`moves ${b.nodes.get(lid).title} (${lid}) to ${parent}[${index}]`);
    } catch {
      // moving a folder into itself: not allowed, as in a real browser
    }
  } else {
    const lid = pick(items);
    say(`deletes ${b.nodes.get(lid).title} (${lid})`);
    await b.removeTree(lid);
  }
}

export async function runSimulation(seed, steps, log = () => {}) {
  const r = rng(seed);
  const w = makeWorld({ compactAfterLogs: 4, trimEveryMs: 0 });
  const first = await w.device('chromium', {
    create: true,
    spec: { toolbar: [{ t: 'seed folder', c: [{ t: 'seed bm', u: 'https://seed/' }] }] },
  });
  await first.engine.join();
  const ff = await w.device('firefox', {
    spec: { toolbar: [{ t: 'seed folder', c: [{ t: 'seed bm', u: 'https://seed/' }] }], menu: [{ t: unique('menu'), u: 'https://m/' }] },
  });
  await ff.engine.join();
  const pick = (arr) => arr[Math.floor(r() * arr.length)];

  for (let step = 0; step < steps; step++) {
    w.tick(Math.floor(r() * 5000));
    const dev = pick(w.devices);
    const roll = r();
    if (roll < 0.55) {
      await randomEdit(dev, r, (m) => log(`step ${step}: ${dev.flavor} ${dev.engine.deviceId} ${m}`, { dev }));
    } else if (roll < 0.9) {
      try {
        await dev.engine.sync();
        log(`step ${step}: ${dev.flavor} ${dev.engine.deviceId} synced`, { dev });
      } catch (e) {
        if (e.code !== 'OFFLINE') throw e;
      }
    } else if (roll < 0.97) {
      dev.storage.offline = !dev.storage.offline;
    } else if (step === Math.floor(steps / 3) || (roll < 0.985 && w.devices.length < 4)) {
      const late = await w.device(pick(['chromium', 'firefox']));
      log(`step ${step}: ${late.flavor} ${late.engine.deviceId} joins late`);
      await late.engine.join();
    } else {
      // Reinstall the extension in this browser: bookmarks stay, extension data is lost.
      if (dev.storage.offline) continue;
      w.devices.splice(w.devices.indexOf(dev), 1);
      const again = await w.device(dev.flavor, { browser: dev.browser, kv: new MemoryKV() });
      log(`step ${step}: ${dev.flavor} ${dev.engine.deviceId} reinstalled as ${again.engine.deviceId}`, { dev, again });
      await again.engine.join();
      log(`step ${step}: rejoined`, { dev: again });
    }
  }

  for (const d of w.devices) d.storage.offline = false;
  for (let round = 0; round < 3; round++) {
    for (const d of w.devices) {
      w.tick();
      await d.engine.sync();
    }
  }
  // Quiet: one more round changes nothing anywhere.
  for (const d of w.devices) {
    w.tick();
    const res = await d.engine.sync();
    assert.equal(res.sent, 0, `seed ${seed}: device still sending changes`);
    assert.equal(res.applied, 0, `seed ${seed}: device still changing bookmarks`);
    assert.deepEqual(res.failures, [], `seed ${seed}: apply failures`);
  }

  const [ref, ...rest] = w.devices;
  for (const d of rest) assert.deepEqual(w.view(d), w.view(ref), `seed ${seed}: browsers differ`);
  // A duplicate is two bookmarks with the same title and address, or two folders with the same name
  // (every title the simulation types is unique). A rejoining browser that still has an older
  // version of a bookmark whose address changed elsewhere keeps both: that's for the stage 2 review
  // screen, not something to merge silently.
  for (const d of w.devices) {
    const keys = [...d.browser.nodes.values()]
      .filter((n) => n.kind !== 'separator' && !['Bookmarks Menu', 'Mobile bookmarks'].includes(n.title))
      .map((n) => (n.kind === 'folder' ? `folder:${n.title}` : `bookmark:${n.title} ${n.url}`));
    const dups = keys.filter((k, i) => keys.indexOf(k) !== i);
    assert.deepEqual(dups, [], `seed ${seed}: duplicates in ${d.flavor}`);
  }
  return w;
}


