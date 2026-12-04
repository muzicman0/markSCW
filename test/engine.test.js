import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, settle, PASS, DAY } from './helpers/world.js';
import { FakeBrowser, MemoryKV, allTitles } from './helpers/fake-browser.js';
import { Engine } from '../extension/src/core/engine.js';

const find = (b, title) => [...b.nodes.entries()].find(([, n]) => n.title === title)?.[0];

async function twoBrowsers(specA, specB, flavors = ['chromium', 'firefox']) {
  const w = makeWorld();
  const a = await w.device(flavors[0], { spec: specA, create: true });
  await a.engine.join();
  const b = await w.device(flavors[1], { spec: specB });
  await b.engine.join();
  await settle(w);
  return { w, a, b };
}

function assertSame(w) {
  const [first, ...rest] = w.devices;
  for (const d of rest) assert.deepEqual(w.view(d), w.view(first));
}

test('first browser becomes the synced copy; second joins without duplicates', async () => {
  const spec = {
    toolbar: [
      { t: 'News', c: [{ t: 'BBC', u: 'https://bbc.co.uk/' }, { t: 'Guardian', u: 'https://theguardian.com/' }] },
      { t: 'Mail', u: 'https://mail.example/' },
    ],
  };
  const { w, a, b } = await twoBrowsers(spec, {
    toolbar: [
      { t: 'News', c: [{ t: 'BBC News', u: 'https://bbc.co.uk/' }, { t: 'Reuters', u: 'https://reuters.com/' }] },
      { t: 'Mail', u: 'https://mail.example/' },
    ],
  });
  assertSame(w);
  const v = w.view(a);
  const news = v.toolbar.find((n) => n.t === 'News');
  assert.deepEqual(
    news.c.map((n) => n.t).sort(),
    ['BBC', 'Guardian', 'Reuters'],
    'combined, BBC matched by address, synced title kept',
  );
  assert.equal(v.toolbar.filter((n) => n.t === 'Mail').length, 1);
  assert.equal(allTitles(b.browser).length, new Set(allTitles(b.browser)).size);
});

test('rename in one browser and move in another: both happen, no copy', async () => {
  const { w, a, b } = await twoBrowsers(
    { toolbar: [{ t: 'Work', c: [] }, { t: 'Docs', u: 'https://docs.example/' }] },
    {},
  );
  await a.browser.update(find(a.browser, 'Docs'), { title: 'Documentation' });
  const bDocs = find(b.browser, 'Docs');
  await b.browser.move(bDocs, { parent: find(b.browser, 'Work'), index: 0 });
  w.tick();
  await a.engine.sync();
  w.tick();
  await b.engine.sync();
  await settle(w);
  assertSame(w);
  assert.deepEqual(w.view(a).toolbar, [{ t: 'Work', c: [{ t: 'Documentation', u: 'https://docs.example/' }] }]);
});

test('delete in one browser vs edit in another: the edit wins', async () => {
  const { w, a, b } = await twoBrowsers({ toolbar: [{ t: 'Recipe', u: 'https://food.example/' }] }, {});
  await a.browser.removeTree(find(a.browser, 'Recipe'));
  await b.browser.update(find(b.browser, 'Recipe'), { title: 'Best recipe' });
  w.tick();
  await a.engine.sync();
  w.tick();
  await b.engine.sync();
  await settle(w);
  assertSame(w);
  assert.deepEqual(w.view(a).toolbar, [{ t: 'Best recipe', u: 'https://food.example/' }]);
});

test('folder deleted while a bookmark is added to it: folder restored with just the new bookmark', async () => {
  const { w, a, b } = await twoBrowsers(
    { toolbar: [{ t: 'Trips', c: [{ t: 'Old trip', u: 'https://old.example/' }] }] },
    {},
  );
  await a.browser.removeTree(find(a.browser, 'Trips'));
  await b.browser.create({ parent: find(b.browser, 'Trips'), kind: 'bookmark', title: 'New trip', url: 'https://new.example/' });
  w.tick();
  await a.engine.sync();
  w.tick();
  await b.engine.sync();
  await settle(w);
  assertSame(w);
  assert.deepEqual(w.view(a).toolbar, [{ t: 'Trips', c: [{ t: 'New trip', u: 'https://new.example/' }] }]);
});

test('two browsers adding to the same folder keep each other\'s order', async () => {
  const { w, a, b } = await twoBrowsers(
    { toolbar: [{ t: 'one', u: 'https://1/' }, { t: 'four', u: 'https://4/' }] },
    {},
  );
  await a.browser.create({ parent: '1', index: 1, kind: 'bookmark', title: 'two', url: 'https://2/' });
  await b.browser.create({ parent: b.browser.roots.toolbar, index: 1, kind: 'bookmark', title: 'three', url: 'https://3/' });
  await settle(w);
  assertSame(w);
  const titles = w.view(a).toolbar.map((n) => n.t);
  assert.equal(titles[0], 'one');
  assert.equal(titles[3], 'four');
  assert.deepEqual([...titles.slice(1, 3)].sort(), ['three', 'two']);
});

test('reordering in one browser shows everywhere', async () => {
  const { w, a, b } = await twoBrowsers(
    { toolbar: [{ t: 'A', u: 'https://a/' }, { t: 'B', u: 'https://b/' }, { t: 'C', u: 'https://c/' }] },
    {},
  );
  await b.browser.move(find(b.browser, 'C'), { parent: b.browser.roots.toolbar, index: 0 });
  await settle(w);
  assert.deepEqual(w.view(a).toolbar.map((n) => n.t), ['C', 'A', 'B']);
});

test('Firefox separators and Menu survive a round trip through Chrome', async () => {
  const { w, a, b } = await twoBrowsers(
    {
      menu: [{ t: 'In menu', u: 'https://menu/' }, { sep: true }, { t: 'Also menu', u: 'https://menu2/' }],
      toolbar: [{ t: 'X', u: 'https://x/' }, { sep: true }, { t: 'Y', u: 'https://y/' }],
    },
    {},
    ['firefox', 'chromium'],
  );
  // Chrome shows Menu as a folder in Other.
  const standIn = find(b.browser, 'Bookmarks Menu');
  assert.ok(standIn);
  assert.equal(b.browser.kids.get(standIn).length, 2);
  // Edit in Chrome, check Firefox still has its separators in place.
  await b.browser.update(find(b.browser, 'X'), { title: 'X2' });
  await settle(w);
  const kinds = a.browser.kids.get(a.browser.roots.toolbar).map((lid) => a.browser.nodes.get(lid).kind);
  assert.deepEqual(kinds, ['bookmark', 'separator', 'bookmark']);
  assert.equal(a.browser.kids.get(a.browser.roots.menu).length, 3);
  assertSame(w);
});

test('extension data lost (reinstall): rejoining creates no duplicates', async () => {
  const { w, a, b } = await twoBrowsers(
    { toolbar: [{ t: 'F', c: [{ t: 'g', u: 'https://g/' }] }], menu: [{ t: 'm', u: 'https://m/' }] },
    {},
    ['firefox', 'chromium'],
  );
  const before = allTitles(b.browser).length;
  // Reinstall the extension in Chrome: same bookmarks, empty extension storage.
  w.devices.splice(w.devices.indexOf(b), 1);
  const b2 = await w.device('chromium', { browser: b.browser, kv: new MemoryKV() });
  assert.notEqual(b2.engine.deviceId, b.engine.deviceId);
  await b2.engine.join();
  await settle(w);
  assert.equal(allTitles(b.browser).length, before, 'no new bookmarks or folders');
  assertSame(w);
});

test('offline edits are kept and sent when storage is back', async () => {
  const { w, a, b } = await twoBrowsers({ toolbar: [{ t: 'A', u: 'https://a/' }] }, {});
  a.storage.offline = true;
  await a.browser.create({ parent: '1', kind: 'bookmark', title: 'offline add', url: 'https://off/' });
  w.tick();
  await assert.rejects(a.engine.sync(), { code: 'OFFLINE' });
  a.storage.offline = false;
  await settle(w);
  assert.ok(find(b.browser, 'offline add'));
  assertSame(w);
});

test('wrong passphrase is refused', async () => {
  const w = makeWorld();
  const a = await w.device('chromium', { create: true });
  const e = new Engine({ storage: w.shared.view(), kv: new MemoryKV(), browser: new FakeBrowser(), now: w.now });
  await assert.rejects(e.open(`${PASS}!`), { code: 'WRONG_PASSPHRASE' });
  assert.ok(a.engine.key);
});

test('compaction: old logs are removed and a late browser still gets everything', async () => {
  const w = makeWorld({ compactAfterLogs: 3, trimEveryMs: 0 });
  const a = await w.device('chromium', { spec: { toolbar: [{ t: 'start', u: 'https://s/' }] }, create: true });
  await a.engine.join();
  const b = await w.device('firefox');
  await b.engine.join();
  for (let i = 0; i < 12; i++) {
    await a.browser.create({ parent: '1', kind: 'bookmark', title: `a${i}`, url: `https://a/${i}` });
    w.tick();
    await a.engine.sync();
    w.tick();
    await b.engine.sync();
  }
  const files = [...w.shared.files.keys()].filter((p) => p.startsWith(`devices/${a.engine.deviceId}/log-`));
  assert.ok(files.length < 6, `old logs trimmed (${files.length} left)`);
  const late = await w.device('chromium');
  await late.engine.join();
  await settle(w);
  assertSame(w);
  assert.equal(w.view(late).toolbar.length, 13);
});

test('a browser away longer than the limit must rejoin, and rejoining is safe', async () => {
  const { w, a, b } = await twoBrowsers({ toolbar: [{ t: 'A', u: 'https://a/' }] }, {});
  for (let day = 0; day < 151; day += 10) {
    w.tick(10 * DAY);
    await a.engine.sync(); // a stays in use; b is away
  }
  await a.browser.create({ parent: '1', kind: 'bookmark', title: 'while away', url: 'https://w/' });
  await a.engine.sync();
  await assert.rejects(b.engine.sync(), { code: 'REJOIN_NEEDED' });
  await b.engine.join();
  await settle(w);
  assertSame(w);
  assert.deepEqual(allTitles(b.browser).sort(), ['A', 'while away']);
});

test('folders moved into each other at the same time: no loop, nothing lost', async () => {
  const { w, a, b } = await twoBrowsers({ toolbar: [{ t: 'P', c: [] }, { t: 'Q', c: [] }] }, {});
  await a.browser.move(find(a.browser, 'P'), { parent: find(a.browser, 'Q'), index: 0 });
  await b.browser.move(find(b.browser, 'Q'), { parent: find(b.browser, 'P'), index: 0 });
  w.tick();
  await a.engine.sync();
  w.tick();
  await b.engine.sync();
  await settle(w);
  assertSame(w);
  assert.deepEqual(allTitles(a.browser).sort(), ['P', 'Q']);
});
