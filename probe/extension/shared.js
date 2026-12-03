// Shared by the probe page, the background (service worker or event page) and the offscreen page.
/* exported api, idbGet, idbSet, folderTest, HELPER_NAME */
const api = globalThis.browser ?? globalThis.chrome;
const HELPER_NAME = 'com.devscw.markscw_probe';

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('markscw-probe', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const req = db.transaction('kv').objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Checks permission on a stored folder handle without prompting; if granted, writes, reads back
// and lists a file in a "markscw-probe" subfolder.
async function folderTest(handle, label) {
  const out = { where: label, folderName: handle.name };
  try {
    out.permission = await handle.queryPermission({ mode: 'readwrite' });
  } catch (e) {
    out.permission = `error: ${e.name}: ${e.message}`;
  }
  if (out.permission !== 'granted') return out;
  try {
    const sub = await handle.getDirectoryHandle('markscw-probe', { create: true });
    const name = `${label}-${Date.now()}.txt`;
    const fh = await sub.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(`markSCW probe ${new Date().toISOString()}\n`);
    await w.close();
    out.wrote = name;
    out.readBack = (await (await fh.getFile()).text()).trim();
    let count = 0;
    for await (const entry of sub.values()) { if (entry) count++; }
    out.filesInProbeFolder = count;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = `${e.name}: ${e.message}`;
  }
  return out;
}
