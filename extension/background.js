// markSCW background: owns the sync engine, decides when to sync, and answers the popup and
// settings pages. Runs as a service worker (Chromium) or an event page (Firefox).

import { Engine } from './src/core/engine.js';
import { SyncError, isStorageError } from './src/core/errors.js';
import { exportKey, importKey } from './src/core/crypto.js';
import { WebDavStorage } from './src/storage/webdav.js';
import { BrowserBookmarks, browserInfo } from './src/browser/bookmarks.js';

const api = globalThis.browser ?? globalThis.chrome;
const SYNC_ALARM = 'markscw-sync';
const SYNC_EVERY_MINUTES = 5;
const DEBOUNCE_MS = 4000;

const kv = {
  async get(key) {
    return (await api.storage.local.get(key))[key];
  },
  async set(key, value) {
    await api.storage.local.set({ [key]: value });
  },
};

let engine = null;
let bookmarks = null;
let debounce = null;
let importing = false;

async function settings() {
  return (await kv.get('settings')) ?? null;
}

function storageFor(s) {
  if (s?.storage?.type !== 'webdav') throw new SyncError('NO_STORAGE', 'No storage set up yet.');
  return new WebDavStorage(s.storage);
}

async function adapter() {
  bookmarks ??= new BrowserBookmarks(await browserInfo());
  return bookmarks;
}

async function setStatus(patch) {
  const status = { ...((await kv.get('status')) ?? {}), ...patch };
  await kv.set('status', status);
  const badge = status.state === 'locked' ? '?' : status.state === 'error' ? '!' : '';
  await api.action.setBadgeText({ text: badge });
  if (badge) await api.action.setBadgeBackgroundColor({ color: status.state === 'error' ? '#c62828' : '#757575' });
  return status;
}

// The unlocked key lives in session storage (gone when the browser closes) unless the user chose
// "remember on this computer", which keeps it in local storage.
async function savedKey() {
  const session = (await api.storage.session.get('key')).key;
  if (session) return session;
  return (await settings())?.rememberedKey ?? null;
}

async function getEngine() {
  if (engine) return engine;
  const s = await settings();
  if (!s?.storage) return null;
  const b64 = await savedKey();
  if (!b64) {
    await setStatus({ state: 'locked' });
    return null;
  }
  const e = new Engine({ storage: storageFor(s), kv, browser: await adapter() });
  await e.open(null, { key: await importKey(b64) });
  engine = e;
  return engine;
}

async function rememberKey(key, remember) {
  const b64 = await exportKey(key);
  await api.storage.session.set({ key: b64 });
  const s = await settings();
  if (remember) s.rememberedKey = b64;
  else delete s.rememberedKey;
  s.remember = !!remember;
  await kv.set('settings', s);
}

async function runSync(reason) {
  const e = await getEngine();
  if (!e) return (await kv.get('status')) ?? {};
  if (!e.joined) return setStatus({ state: 'setup' });
  await setStatus({ state: 'syncing', reason });
  try {
    const result = await e.sync();
    return await setStatus({
      state: 'idle',
      lastSync: Date.now(),
      lastError: null,
      lastResult: { sent: result.sent, applied: result.applied, failures: result.failures.length, notes: result.notes.length },
    });
  } catch (err) {
    const code = err.code ?? 'ERROR';
    if (code === 'REJOIN_NEEDED') return setStatus({ state: 'setup', lastError: { code, message: err.message } });
    console.error('markSCW sync failed', err);
    return setStatus({ state: 'error', lastError: { code, message: err.message, storage: isStorageError(err) } });
  }
}

function scheduleSync(reason) {
  if (importing || engine?.applying) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => runSync(reason), DEBOUNCE_MS);
}

// --- Triggers ------------------------------------------------------------------------------------
// Create the timer once; recreating it each time the background wakes would keep postponing it.
api.alarms.get(SYNC_ALARM).then((a) => {
  if (!a) api.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_EVERY_MINUTES });
});
api.alarms.onAlarm.addListener((a) => {
  if (a.name === SYNC_ALARM) runSync('timer');
});
api.runtime.onStartup.addListener(() => runSync('startup'));
api.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') api.runtime.openOptionsPage();
});
for (const ev of ['onCreated', 'onChanged', 'onMoved', 'onRemoved', 'onChildrenReordered']) {
  api.bookmarks[ev]?.addListener(() => scheduleSync('bookmark change'));
}
api.bookmarks.onImportBegan?.addListener(() => {
  importing = true;
});
api.bookmarks.onImportEnded?.addListener(() => {
  importing = false;
  scheduleSync('import finished');
});

// --- Messages from the popup and settings page --------------------------------------------------
const handlers = {
  async status() {
    const s = await settings();
    const status = (await kv.get('status')) ?? {};
    const b = await adapter();
    return {
      ...status,
      configured: !!s?.storage,
      storage: s?.storage ? { url: s.storage.url, username: s.storage.username, folder: s.storage.folder } : null,
      remember: !!s?.remember,
      unlocked: !!(await savedKey()),
      joined: engine ? engine.joined : !!(await kv.get('local'))?.joined,
      browser: b.info,
      browserSyncOn: await b.browserSyncOn(),
    };
  },

  // Check the WebDAV details and whether a sync already exists there.
  async probe({ storage }) {
    const st = storageFor({ storage: { type: 'webdav', ...storage } });
    return { exists: (await st.read('vault.json')) !== null };
  },

  // Save storage details, unlock (or create) the sync, and join this browser.
  async connect({ storage, passphrase, create, remember }) {
    const s = { ...((await settings()) ?? {}), storage: { type: 'webdav', ...storage } };
    await kv.set('settings', s);
    engine = null;
    const e = new Engine({ storage: storageFor(s), kv, browser: await adapter() });
    await e.open(passphrase, { create });
    await rememberKey(e.key, remember);
    engine = e;
    await setStatus({ state: 'syncing', lastError: null });
    try {
      await e.join();
      return await setStatus({ state: 'idle', lastSync: Date.now() });
    } catch (err) {
      return setStatus({ state: 'error', lastError: { code: err.code ?? 'ERROR', message: err.message } });
    }
  },

  async unlock({ passphrase }) {
    const s = await settings();
    const e = new Engine({ storage: storageFor(s), kv, browser: await adapter() });
    await e.open(passphrase);
    await rememberKey(e.key, s.remember);
    engine = e;
    await setStatus({ state: e.joined ? 'idle' : 'setup', lastError: null });
    return runSync('unlocked');
  },

  async rejoin() {
    const e = await getEngine();
    if (!e) throw new SyncError('LOCKED', 'Unlock first.');
    await e.join();
    return setStatus({ state: 'idle', lastSync: Date.now(), lastError: null });
  },

  async syncNow() {
    clearTimeout(debounce);
    return runSync('manual');
  },

  async setRemember({ remember }) {
    const b64 = await savedKey();
    const s = await settings();
    if (remember && b64) s.rememberedKey = b64;
    else delete s.rememberedKey;
    s.remember = !!remember;
    await kv.set('settings', s);
    return true;
  },

  // Forget everything on this browser (bookmarks themselves are untouched).
  async disconnect() {
    engine = null;
    await api.storage.local.clear();
    await api.storage.session.clear();
    await setStatus({});
    return true;
  },
};

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = handlers[msg?.cmd];
  if (!handler) return false;
  handler(msg)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: { code: err.code ?? 'ERROR', message: err.message } }));
  return true;
});
