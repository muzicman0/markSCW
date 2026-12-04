// The real bookmarks adapter (extension/src/browser/bookmarks.js) against a mock of the extension
// bookmarks API, in Chromium flavour (folderType roots, numeric IDs, Chrome's same-folder move
// index counting the item's old place, an Edge-style extra root, a managed root) and Firefox
// flavour (fixed root IDs, separators, node.type).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../extension/src/core/engine.js';
import { MemoryStorage } from '../extension/src/storage/memory.js';
import { MemoryKV } from './helpers/fake-browser.js';

function mockBookmarks(flavor) {
  let next = 100;
  const nodes = new Map();
  const add = (id, parentId, props) => {
    nodes.set(id, { id, parentId, children: props.folder ? [] : undefined, ...props });
    if (parentId) nodes.get(parentId).children.push(id);
  };
  add('0', null, { folder: true, title: '' });
  if (flavor === 'chromium') {
    add('1', '0', { folder: true, title: 'Bookmarks bar', folderType: 'bookmarks-bar', syncing: true });
    add('2', '0', { folder: true, title: 'Other bookmarks', folderType: 'other', syncing: true });
    add('549', '0', { folder: true, title: 'Workspaces', syncing: true });
    add('9', '0', { folder: true, title: 'Managed', folderType: 'managed', unmodifiable: 'managed' });
    add('550', '549', { folder: false, title: 'workspace thing', url: 'https://ws/' });
  } else {
    for (const [id, title] of [['menu________', 'Bookmarks Menu'], ['toolbar_____', 'Bookmarks Toolbar'], ['unfiled_____', 'Other Bookmarks'], ['mobile______', 'Mobile Bookmarks']]) {
      add(id, '0', { folder: true, title, type: 'folder' });
    }
  }
  const view = (id, deep) => {
    const n = nodes.get(id);
    const out = { id: n.id, title: n.title };
    if (n.parentId) {
      out.parentId = n.parentId;
      out.index = nodes.get(n.parentId).children.indexOf(id);
    }
    if (n.url !== undefined) out.url = n.url;
    if (n.type) out.type = n.type;
    if (n.folderType) out.folderType = n.folderType;
    if (n.syncing !== undefined) out.syncing = n.syncing;
    if (deep && n.children) out.children = n.children.map((c) => view(c, true));
    return out;
  };
  const api = {
    nodes,
    async getTree() {
      return [view('0', true)];
    },
    async get(id) {
      return [view(id, false)];
    },
    async create({ parentId, index, title, url, type }) {
      const id = flavor === 'firefox' ? `ff${next++}` : String(next++);
      const kind = type ?? (url === undefined ? 'folder' : 'bookmark');
      if (kind === 'separator' && flavor !== 'firefox') throw new Error('no separators');
      const n = { id, parentId, title: title ?? '', children: kind === 'folder' ? [] : undefined };
      if (kind === 'bookmark') n.url = url;
      if (flavor === 'firefox') n.type = kind;
      nodes.set(id, n);
      const sib = nodes.get(parentId).children;
      sib.splice(index ?? sib.length, 0, id);
      return view(id, false);
    },
    async update(id, { title, url }) {
      const n = nodes.get(id);
      if (title !== undefined) n.title = title;
      if (url !== undefined) n.url = url;
    },
    async move(id, { parentId, index }) {
      const n = nodes.get(id);
      const old = nodes.get(n.parentId).children;
      const from = old.indexOf(id);
      old.splice(from, 1);
      let at = index;
      // Chromium: a same-folder move's index counts the item's old place.
      if (flavor === 'chromium' && n.parentId === parentId && from < index) at = index - 1;
      const sib = nodes.get(parentId).children;
      sib.splice(Math.min(at, sib.length), 0, id);
      n.parentId = parentId;
    },
    async remove(id) {
      const n = nodes.get(id);
      if (n.children?.length) throw new Error('not empty');
      const sib = nodes.get(n.parentId).children;
      sib.splice(sib.indexOf(id), 1);
      nodes.delete(id);
    },
  };
  return api;
}

// The adapter reads the global API when it loads, so install a switchable mock first.
const current = { bookmarks: null };
globalThis.chrome = {
  bookmarks: new Proxy({}, { get: (_, k) => current.bookmarks[k] }),
  runtime: {},
};
const { BrowserBookmarks } = await import('../extension/src/browser/bookmarks.js');

function titlesUnder(mock, rootId) {
  const out = [];
  const walk = (id) => {
    for (const c of mock.nodes.get(id).children) {
      const n = mock.nodes.get(c);
      out.push(n.children ? `[${n.title}]` : n.url ? n.title : '---');
      if (n.children) walk(c);
    }
  };
  walk(rootId);
  return out;
}

test('adapter: Chromium and Firefox stay in step through the real adapter', async () => {
  const storage = new MemoryStorage();
  let t = Date.UTC(2026, 11, 3);
  const now = () => (t += 1000);
  const make = async (flavor, family, create) => {
    const mock = mockBookmarks(flavor);
    current.bookmarks = mock;
    const adapter = new BrowserBookmarks({ family });
    const engine = new Engine({ storage: storage.view(), kv: new MemoryKV(), browser: adapter, now, options: { iterations: 1000 } });
    await engine.open('pw', { create });
    return { mock, adapter, engine };
  };
  const use = (d) => {
    current.bookmarks = d.mock;
  };

  const c = await make('chromium', 'chromium', true);
  for (const [i, title] of ['A', 'B', 'C', 'D'].entries()) {
    await c.mock.create({ parentId: '1', index: i, title, url: `https://${title}/` });
  }
  await c.engine.join();
  const ff = await make('firefox', 'firefox', false);
  await ff.mock.create({ parentId: 'toolbar_____', index: 0, type: 'separator' });
  await ff.mock.create({ parentId: 'menu________', index: 0, title: 'In menu', url: 'https://menu/' });
  await ff.engine.join();
  use(c);
  await c.engine.sync();

  assert.deepEqual(c.adapter.caps.roots.sort(), ['other', 'toolbar'], 'Workspaces and managed roots are not synced');
  assert.deepEqual(titlesUnder(c.mock, '549'), ['workspace thing'], 'Workspaces untouched');
  assert.deepEqual(titlesUnder(c.mock, '2'), ['[Bookmarks Menu]', 'In menu']);

  // Reorder in Chromium with same-folder moves both ways (A B C D -> D A C B).
  await c.adapter.move([...c.mock.nodes.values()].find((n) => n.title === 'D').id, { parent: '1', index: 0 });
  await c.adapter.move([...c.mock.nodes.values()].find((n) => n.title === 'B').id, { parent: '1', index: 3 });
  assert.deepEqual(titlesUnder(c.mock, '1'), ['D', 'A', 'C', 'B'], 'adapter moves land where asked');
  await c.engine.sync();
  use(ff);
  await ff.engine.sync();
  assert.deepEqual(titlesUnder(ff.mock, 'toolbar_____').filter((x) => x !== '---'), ['D', 'A', 'C', 'B']);
  assert.equal(titlesUnder(ff.mock, 'toolbar_____').filter((x) => x === '---').length, 1, 'separator kept');

  // And back the other way, Firefox -> Chromium.
  await ff.adapter.move([...ff.mock.nodes.values()].find((n) => n.title === 'A').id, { parent: 'toolbar_____', index: 4 });
  await ff.engine.sync();
  use(c);
  await c.engine.sync();
  const ffOrder = titlesUnder(ff.mock, 'toolbar_____').filter((x) => x !== '---');
  assert.deepEqual(titlesUnder(c.mock, '1'), ffOrder);
  assert.equal(await c.adapter.browserSyncOn(), true, 'Chromium sync detected from the roots');
});
