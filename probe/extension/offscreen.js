/* global api, idbGet, folderTest */
api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.cmd !== 'folder') return false;
  (async () => {
    const handle = await idbGet('dir');
    if (!handle) return 'no folder chosen yet';
    return folderTest(handle, `${msg.browser}-offscreen`);
  })().then(sendResponse, (e) => sendResponse(`error: ${e.name}: ${e.message}`));
  return true;
});
