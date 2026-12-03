// Chromium runs this as a service worker (load shared.js here); Firefox loads shared.js first as an
// event page script.
/* global api, idbGet, folderTest, HELPER_NAME */
if (typeof importScripts === 'function' && typeof idbGet === 'undefined') importScripts('shared.js');

api.action.onClicked.addListener(() => {
  api.tabs.create({ url: api.runtime.getURL('probe.html') });
});

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target === 'offscreen') return false;
  const run = { 'bg-folder': () => bgFolder(msg.browser), native: () => native() }[msg?.cmd];
  if (!run) return false;
  run().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
  return true;
});

async function bgFolder(browser) {
  const out = {
    context: typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope
      ? 'service worker' : 'event page',
  };
  let handle;
  try {
    handle = await idbGet('dir');
  } catch (e) {
    out.direct = `could not load folder handle: ${e.name}: ${e.message}`;
  }
  if (handle) out.direct = await folderTest(handle, `${browser}-background`);
  else out.direct ??= 'no folder chosen yet';

  if (api.offscreen) {
    try {
      const exists = api.offscreen.hasDocument ? await api.offscreen.hasDocument() : false;
      if (!exists) {
        await api.offscreen.createDocument({
          url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Folder access test',
        });
      }
      out.offscreen = await api.runtime.sendMessage({ target: 'offscreen', cmd: 'folder', browser });
    } catch (e) {
      out.offscreen = `error: ${e.message}`;
    }
  } else {
    out.offscreen = 'offscreen API not available';
  }
  return out;
}

async function native() {
  const started = Date.now();
  const reply = await api.runtime.sendNativeMessage(HELPER_NAME, { ping: 'markSCW', at: started });
  return { ok: true, roundTripMs: Date.now() - started, reply };
}
