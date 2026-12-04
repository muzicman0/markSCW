# Testing markSCW (stage 1)

## Automated tests

Needs Node 20 or later; no packages to install.

```
npm test                                  # everything (about 30 seconds)
SIM_RUNS=1500 SIM_STEPS=250 npm test      # a longer random simulation sweep
```

## In real browsers

Stage 1 syncs through **WebDAV** only (Nextcloud, ownCloud, NAS, hosting). Use a test folder
name at first, and keep the stage 0 Brave backup handy.

**Before you start, in each browser you'll test:**
- Turn **Floccus off**.
- Either turn the browser's own bookmark sync off, or plan to use markSCW on only one install of
  that browser (the "bridge" setup in PLAN.md section 6).
- For Nextcloud, create an **app password** (Settings → Security → Devices & sessions).

**Load the extension** (it's the `extension` folder):

| Browser | Steps |
|---|---|
| Chrome / Edge / Brave | `chrome://extensions` (or `edge://`, `brave://`) → Developer mode → **Load unpacked** → choose `extension` |
| Firefox | `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → choose `extension/manifest.json` (removed when Firefox closes) |

The settings page opens by itself on install (otherwise: right-click the toolbar icon → Options).

**First browser:**
1. Enter your server address (for Nextcloud just `https://your.server`), username, app password,
   and a folder name such as `markSCW-test`. Press **Connect** and allow access to the server.
2. Choose a passphrase (8+ characters) and press **Back up and start syncing**. A backup HTML file
   of this browser's bookmarks is downloaded first.

**Second browser:** same server details and folder, then the same passphrase → **Back up and
join**.

**Things to try** (sync runs about 4 seconds after a change, every 5 minutes, and on **Sync now**
in the toolbar popup):
- Add, rename, move and delete bookmarks and folders in one browser; sync both; compare.
- Rename a bookmark in one browser and move it in the other before syncing: you should get one
  bookmark, renamed and moved.
- Delete something in one browser and edit it in the other before syncing: the edit wins.
- Reorder a folder by dragging.
- Firefox: separators and the Bookmarks Menu (Chromium shows it as a "Bookmarks Menu" folder in
  Other bookmarks).
- Disconnect the network, make changes, reconnect.
- Restart the browser: the popup shows "Locked" until you enter the passphrase (unless you chose
  to remember it).

**Worth reporting:** any duplicate, anything lost, anything that doesn't arrive after a sync on
both sides, error messages in the popup, and errors in the extension's console
(`chrome://extensions` → markSCW → "service worker" / Firefox: `about:debugging` → Inspect).

On the server, the folder holds only `vault.json` (no bookmarks) and encrypted `.enc` files.
