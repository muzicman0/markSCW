# Stage 0 probe

A throwaway test extension for the checks in stage 0 of [PLAN.md](../PLAN.md). It isn't part of
markSCW and will be deleted once the results are in.

It records:

1. **Bookmark layout:** top-level folders, counts, folder depth, which fields each browser
   provides, Chrome's account/device split, and "Imported from…" folders. **No bookmark titles or
   addresses** are recorded (only the browser's own top-level folder names, and folders whose
   name starts with "Imported" or "From Chrome" and similar), so the results are safe to paste.
2. **Folder access:** whether the browser's folder picker exists, whether the background can use
   the chosen folder with no page open, and whether permission survives a browser restart.
3. **Helper connection:** whether the browser can talk to a small local program (native messaging).

It changes no bookmarks.

## 1. Install the stand-in helper (once per computer)

It needs Python 3. The helper only echoes messages back; it reads and writes no files.

- **Windows:** in the `probe\helper` folder, run
  `powershell -ExecutionPolicy Bypass -File install.ps1`
  (current user only, no admin). If Python came from the Microsoft Store and the helper test
  fails, install Python from python.org instead.
- **Linux / macOS:** run `probe/helper/install.sh`. It only adds the helper to browsers that
  are already installed.

Run it **after** the probe folder is in its final place: the registration points at this folder.
Remove it later with `install.ps1 -Uninstall` or `install.sh --uninstall`.

## 2. Load the probe

| Browser | Steps |
|---|---|
| Chrome | `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose `probe/extension` |
| Edge | `edge://extensions` → **Developer mode** → **Load unpacked** → choose `probe/extension` |
| Brave | `brave://extensions` → **Developer mode** → **Load unpacked** → choose `probe/extension` |
| Firefox | `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → choose `probe/extension/manifest.json` |

Firefox removes temporary add-ons when it closes; that's fine, since Firefox has no folder picker
and step 4 below doesn't apply to it. A warning about unrecognised manifest keys is expected in
each browser: the manifest serves all of them.

## 3. Run it (in each browser)

Click the probe's toolbar button (it may be under the puzzle-piece menu) to open the probe page,
then:

1. **Bookmark layout**
2. **Choose a test folder**: an empty folder anywhere. Skipped automatically where there's no
   picker (Firefox, and Brave unless its flag is on).
3. **Test folder from background**
4. **Restart the browser**, open the probe page again, look at the new
   "folder: on page load" result, then press **Re-grant folder access** and note whether the
   browser asked anything (and what it said).
5. **Test helper**

Then press **Copy results** and paste them back, with a note of anything the browser asked or
showed along the way.

Optional extra for Brave: turn on `brave://flags/#file-system-access-api`, restart, and repeat
steps 2–4, to see whether the picker works there once enabled.
