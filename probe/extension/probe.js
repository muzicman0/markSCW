/* global api, idbGet, idbSet, folderTest */
const $ = (id) => document.getElementById(id);
let browser = { name: 'unknown' };

// Folder titles that browsers create when importing from another browser. Only folders matching
// this are reported by title; every other folder title stays private.
const IMPORT_FOLDER = /^(imported\b|from (google )?chrome\b|from (microsoft )?edge\b|from (mozilla )?firefox\b|from brave\b|from safari\b)/i;

async function detectBrowser() {
  const ua = navigator.userAgent;
  if (api.runtime.getBrowserInfo) {
    const i = await api.runtime.getBrowserInfo();
    return { name: i.name, version: i.version, ua };
  }
  let name = 'Chrome';
  if (navigator.brave && (await navigator.brave.isBrave())) name = 'Brave';
  else if (/Edg\//.test(ua)) name = 'Edge';
  else if (/OPR\//.test(ua)) name = 'Opera';
  else if (/Vivaldi/.test(ua)) name = 'Vivaldi';
  return { name, version: ua.match(/Chrome\/([\d.]+)/)?.[1], ua };
}

async function record(test, data) {
  const { results = [] } = await api.storage.local.get('results');
  results.push({ test, at: new Date().toISOString(), browser: `${browser.name} ${browser.version ?? ''}`.trim(), data });
  await api.storage.local.set({ results });
  await render();
}

async function render() {
  const { results = [] } = await api.storage.local.get('results');
  $('results').textContent = results.length ? JSON.stringify(results, null, 2) : 'No results yet.';
}

function status(text) { $('status').textContent = text; }

async function guarded(label, fn) {
  status(`${label}…`);
  try {
    await fn();
    status(`${label}: done.`);
  } catch (e) {
    await record(label, { ok: false, error: `${e.name ?? 'Error'}: ${e.message ?? e}` });
    status(`${label}: failed (see results).`);
  }
}

// --- 1. Bookmark layout ---------------------------------------------------------------------
function kind(node) {
  if (node.type === 'separator') return 'separator';
  if (node.type === 'folder' || (node.type === undefined && node.url === undefined)) return 'folder';
  return 'bookmark';
}

function countAll(node) {
  let n = 0;
  for (const c of node.children ?? []) n += kind(c) === 'folder' ? 1 + countAll(c) : 1;
  return n;
}

async function shape() {
  const [top] = await api.bookmarks.getTree();
  const bookmarkFields = new Set();
  const folderFields = new Set();
  const urlCounts = new Map();

  const walk = (node, depth, s) => {
    for (const c of node.children ?? []) {
      const k = kind(c);
      if (k === 'separator') { s.separators++; continue; }
      if (k === 'bookmark') {
        s.bookmarks++;
        Object.keys(c).forEach((f) => bookmarkFields.add(f));
        urlCounts.set(c.url, (urlCounts.get(c.url) ?? 0) + 1);
        continue;
      }
      s.folders++;
      Object.keys(c).forEach((f) => folderFields.add(f));
      s.maxDepth = Math.max(s.maxDepth, depth + 1);
      if (IMPORT_FOLDER.test(c.title)) s.importFolders.push({ title: c.title, depth: depth + 1, items: countAll(c) });
      walk(c, depth + 1, s);
    }
  };

  const roots = (top.children ?? []).map((r) => {
    const s = {
      id: r.id, title: r.title, folderType: r.folderType, syncing: r.syncing, unmodifiable: r.unmodifiable,
      folders: 0, bookmarks: 0, separators: 0, maxDepth: 0, importFolders: [],
    };
    walk(r, 0, s);
    return s;
  });

  const dupUrls = [...urlCounts.values()].filter((n) => n > 1);
  await record('bookmark layout', {
    rootFields: Object.keys(top),
    roots,
    accountAndDeviceTrees: roots.some((r) => r.syncing === true) && roots.some((r) => r.syncing === false),
    totals: {
      bookmarks: roots.reduce((a, r) => a + r.bookmarks, 0),
      folders: roots.reduce((a, r) => a + r.folders, 0),
      separators: roots.reduce((a, r) => a + r.separators, 0),
      addressesSavedMoreThanOnce: dupUrls.length,
      extraCopies: dupUrls.reduce((a, n) => a + n - 1, 0),
    },
    bookmarkFields: [...bookmarkFields].sort(),
    folderFields: [...folderFields].sort(),
  });
}

// --- 2-4. Folder access ---------------------------------------------------------------------
async function pickFolder() {
  if (typeof window.showDirectoryPicker !== 'function') {
    await record('folder: choose', { available: false, note: 'This browser has no folder picker (showDirectoryPicker).' });
    return;
  }
  const handle = await window.showDirectoryPicker({ id: 'markscw-probe', mode: 'readwrite' });
  await idbSet('dir', handle);
  await record('folder: choose', { available: true, result: await folderTest(handle, `${browser.name}-page`) });
}

async function checkOnLoad() {
  if (typeof window.showDirectoryPicker !== 'function') return;
  const handle = await idbGet('dir');
  if (!handle) return;
  await record('folder: on page load (no click yet)', await folderTest(handle, `${browser.name}-pageload`));
}

async function regrant() {
  const handle = await idbGet('dir');
  if (!handle) { await record('folder: re-grant', { note: 'No folder chosen yet.' }); return; }
  const before = await handle.queryPermission({ mode: 'readwrite' });
  const after = await handle.requestPermission({ mode: 'readwrite' });
  await record('folder: re-grant', { before, after, result: await folderTest(handle, `${browser.name}-regrant`) });
}

async function bgFolder() {
  await record('folder: from background', await api.runtime.sendMessage({ cmd: 'bg-folder', browser: browser.name }));
}

// --- 5. Helper ------------------------------------------------------------------------------
async function nativeTest() {
  await record('helper (native messaging)', await api.runtime.sendMessage({ cmd: 'native' }));
}

// --- Wiring ---------------------------------------------------------------------------------
$('btn-shape').onclick = () => guarded('bookmark layout', shape);
$('btn-pick').onclick = () => guarded('folder: choose', pickFolder);
$('btn-bg').onclick = () => guarded('folder: from background', bgFolder);
$('btn-regrant').onclick = () => guarded('folder: re-grant', regrant);
$('btn-native').onclick = () => guarded('helper (native messaging)', nativeTest);
$('btn-copy').onclick = async () => {
  await navigator.clipboard.writeText($('results').textContent);
  status('Results copied.');
};
$('btn-clear').onclick = async () => {
  await api.storage.local.set({ results: [] });
  await render();
  status('Results cleared.');
};

(async () => {
  browser = await detectBrowser();
  $('browser').textContent = `${browser.name} ${browser.version ?? ''}`;
  await render();
  await guarded('folder: on page load', checkOnLoad);
  status('');
})();
