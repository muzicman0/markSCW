// The browser's bookmarks, through the extension bookmarks API, in the shape the engine expects
// (the same interface as test/helpers/fake-browser.js).
//
// Top-level folders are mapped by folderType in Chromium browsers (stage 0: bookmarks-bar, other,
// mobile) and by fixed IDs in Firefox. Any other top-level folder (managed/company bookmarks, Edge
// Workspaces, anything new) is left alone and never synced.

const api = globalThis.browser ?? globalThis.chrome;

const FIREFOX_ROOTS = { toolbar_____: 'toolbar', unfiled_____: 'other', menu________: 'menu', mobile______: 'mobile' };
const CHROMIUM_TYPES = { 'bookmarks-bar': 'toolbar', other: 'other', mobile: 'mobile' };
const CHROMIUM_IDS = { 1: 'toolbar', 2: 'other', 3: 'mobile' }; // older Chromium without folderType

const kindOf = (n) => (n.type ? n.type : n.url === undefined ? 'folder' : 'bookmark');

export async function browserInfo() {
  if (api.runtime.getBrowserInfo) {
    const i = await api.runtime.getBrowserInfo();
    return { family: 'firefox', name: i.name, version: i.version };
  }
  const ua = navigator.userAgent;
  let name = 'Chrome';
  if (navigator.brave && (await navigator.brave.isBrave().catch(() => false))) name = 'Brave';
  else if (/Edg\//.test(ua)) name = 'Edge';
  else if (/OPR\//.test(ua)) name = 'Opera';
  else if (/Vivaldi/.test(ua)) name = 'Vivaldi';
  return { family: 'chromium', name, version: ua.match(/Chrome\/([\d.]+)/)?.[1] };
}

export class BrowserBookmarks {
  constructor(info) {
    this.info = info;
    this.firefox = info.family === 'firefox';
    this.caps = { roots: [], separators: this.firefox };
  }

  rootKey(node) {
    if (this.firefox) return FIREFOX_ROOTS[node.id] ?? null;
    if (node.folderType !== undefined) return CHROMIUM_TYPES[node.folderType] ?? null;
    return CHROMIUM_IDS[node.id] ?? null;
  }

  async readTree() {
    const [top] = await api.bookmarks.getTree();
    const roots = {};
    const nodes = new Map();
    const walk = (folder) => {
      for (const c of folder.children ?? []) {
        const kind = kindOf(c);
        nodes.set(c.id, { localId: c.id, parent: folder.id, index: c.index, kind, title: c.title ?? '', url: c.url });
        if (kind === 'folder') walk(c);
      }
    };
    for (const r of top.children ?? []) {
      const key = this.rootKey(r);
      if (!key || roots[key]) continue;
      roots[key] = r.id;
      walk(r);
    }
    this.caps.roots = Object.keys(roots);
    return { roots, nodes };
  }

  // True when the browser's own sync is on for any synced root (Chromium reports this; Firefox doesn't).
  async browserSyncOn() {
    const [top] = await api.bookmarks.getTree();
    return (top.children ?? []).some((r) => this.rootKey(r) && r.syncing === true);
  }

  async create({ parent, index, kind, title, url }) {
    const details = { parentId: parent, index };
    if (kind === 'separator') details.type = 'separator';
    else {
      details.title = title ?? '';
      if (kind === 'bookmark') details.url = url;
    }
    const node = await api.bookmarks.create(details);
    return node.id;
  }

  async update(localId, patch) {
    await api.bookmarks.update(localId, patch);
  }

  // Moves so the item ends at `index` in `parent`. Browsers differ on whether a same-folder move's
  // index counts the item's old place, so check and correct once.
  async move(localId, { parent, index }) {
    const [before] = await api.bookmarks.get(localId);
    let target = index;
    if (!this.firefox && before.parentId === parent && before.index < index) target = index + 1;
    await api.bookmarks.move(localId, { parentId: parent, index: target });
    const [after] = await api.bookmarks.get(localId);
    if (after.parentId === parent && after.index !== index) {
      const fix = after.index < index ? index + 1 : index;
      await api.bookmarks.move(localId, { parentId: parent, index: fix });
    }
  }

  async remove(localId) {
    await api.bookmarks.remove(localId);
  }
}

// The browser's bookmarks as an HTML file every browser can import (a backup before joining).
export async function exportHtml() {
  const [top] = await api.bookmarks.getTree();
  const esc = (s = '') => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const secs = (ms) => Math.floor((ms ?? Date.now()) / 1000);
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  const walk = (node, depth) => {
    const pad = '    '.repeat(depth);
    for (const c of node.children ?? []) {
      const kind = kindOf(c);
      if (kind === 'separator') lines.push(`${pad}<HR>`);
      else if (kind === 'bookmark') lines.push(`${pad}<DT><A HREF="${esc(c.url)}" ADD_DATE="${secs(c.dateAdded)}">${esc(c.title)}</A>`);
      else {
        lines.push(`${pad}<DT><H3 ADD_DATE="${secs(c.dateAdded)}">${esc(c.title)}</H3>`, `${pad}<DL><p>`);
        walk(c, depth + 1);
        lines.push(`${pad}</DL><p>`);
      }
    }
  };
  walk(top, 1);
  lines.push('</DL><p>');
  return lines.join('\n');
}
