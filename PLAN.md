# markSCW: plan

A browser extension that keeps bookmarks the same across Chrome, Edge, Brave, Firefox and other
browsers, **without creating duplicates**, and is meant to be released publicly (Chrome Web Store,
Edge Add-ons, Firefox Add-ons). Android is out of scope for now.

Written 2026-12-03, revised the same day after the first review. Nothing is built yet.

---

## 1. Goals

1. **No duplicates, ever created by the sync itself.** Renaming, moving or editing a bookmark in one
   browser changes it everywhere; it never leaves an old and a new copy.
2. **Works across browser families.** Chrome ↔ Firefox ↔ Edge ↔ Brave, any mix.
3. **Private.** Bookmarks are encrypted on the device before they're stored anywhere. Whoever holds
   the storage (Google, Dropbox, a WebDAV host, us) can't read them.
4. **No server for us to run.** Users bring their own storage (section 3), so there's no service to
   pay for, keep online, secure, or answer for.
5. **Easy to start.** Installing on a second browser is one screen and one button in the normal
   case, even when the two browsers' bookmarks differ (section 6). No conflict list to work through.
6. **Safe with existing bookmarks.** Joining never deletes a bookmark; a backup is taken first and
   the join can be undone.
7. **Duplicates that already exist** (from Floccus or manual copying) are found and shown on a
   review screen; nothing merges until you approve it.

Not goals (at first): sharing bookmarks between people, Android/iOS, syncing open tabs or history,
importing Floccus sync files (the first browser you install on is the import).

---

## 2. Why other sync tools make duplicates

This shapes the whole design, so it comes first.

- **They compare whole bookmark trees.** Each sync, the tool lines up "what this browser has" with
  "what the storage has" by title, URL and folder. If you rename or move a bookmark, it no longer
  matches, so the tool keeps both.
- **Two browsers write at once.** Both upload their full tree; the merge can't tell which version is
  newer, so it keeps everything.
- **First setup on a second browser.** The browser already has its own copy of most bookmarks; the
  tool adds the synced copy next to it.
- **Browser bookmark IDs aren't shared.** Chrome's bookmark "id 152" means nothing to Firefox, so
  the tool has nothing permanent to match on.

**markSCW's answer:**

- Every bookmark and folder gets a **permanent ID of our own** (a random UUID) the first time it's
  synced. Each browser keeps a small table: "my local bookmark 152 = UUID 7f3a…".
- Instead of uploading whole trees, each browser records **changes** ("UUID 7f3a renamed to X",
  "UUID 91bc moved into folder Y", "UUID 22d0 deleted"). Every change is tied to the ID, so a
  rename or move can't turn into a second copy.
- Each browser writes **only its own files**, so two browsers never overwrite each other
  (section 4).
- The first setup on each browser goes through a **join step** (section 6).

---

## 3. Where the bookmarks are stored (the main decision)

Every storage type is a small "adapter" with the same operations (list files, read a file, write a
new file, delete one of this device's files), so adding one doesn't touch the sync logic. The user
picks one in settings; every browser in a sync must use the same storage.

| Option | Needs anything installed? | Browsers | Notes |
|---|---|---|---|
| **A. WebDAV** (Nextcloud, ownCloud, NAS, hosting) | No | All | Built first. Easiest to test against a Nextcloud server. |
| **B. A folder on this computer** (local, network share, or a folder kept in step by Dropbox / OneDrive / Google Drive / iCloud / Syncthing / driveSCW) | Chrome & Edge: no. Firefox & Brave: a small helper program | All, with the helper | Covers almost any cloud service with no sign-in code of ours. See below. |
| **C. driveSCW** | driveSCW | All | Uses a Nextcloud/WebDAV account you've already set up in driveSCW. See below. |
| D. Google Drive (direct, via its API) | No | All | For people with no desktop sync app. Needs Google's OAuth verification. Later. |
| Ruled out: browser's own `storage.sync` | – | – | Chrome only syncs to Chrome, Firefox to Firefox, ~100 KB limit. |
| Ruled out: a service we host | – | – | Monthly bill, accounts, uptime, abuse, privacy liability. |

### B. Folder storage

A browser extension can't open an ordinary file path the way a desktop program can. Two ways
around that:

1. **Chrome and Edge: the browser's folder picker** (File System Access API). You choose the folder
   once in settings. Confirmed in Chrome (stage 0): by default access lapses at each browser
   restart, but the first time access is restored after a restart, Chrome offers **"Allow on every
   visit"**. Once that's chosen, the folder stays reachable across restarts with no clicks, from
   the background too. Setup therefore picks the folder, then walks through one restart-style
   re-grant with "Allow on every visit" highlighted. If access is ever lost (permission revoked,
   site data cleared), sync pauses and the popup shows a one-click "Resume sync". Brave turns
   this API off by default, and Firefox doesn't have it.
2. **Every browser: a small helper program** (native messaging). It's a tiny program, installed
   once per computer, that the extension asks to read and write files in the one folder you chose.
   It's the only way to reach a folder from Firefox and Brave. The browser stores can't install it,
   so it's a separate download (Windows, macOS, Linux). driveSCW installs it automatically
   (section C).

Dragging a folder onto the settings page was considered as a no-install fallback and rejected:
in Chromium browsers it uses the same API as the picker (so it's off in Brave too), and in Firefox
a dropped folder can only be read, can't be written to, and is forgotten when the page closes.
That's enough to restore from a backup file, not to keep syncing.

Why cloud-synced folders are safe with this design: each device only ever creates **its own new
files** and never edits a file after writing it, so Dropbox/OneDrive/etc. never see two computers
change the same file and never make "conflicted copy" files. Files are written under a temporary
name and renamed when complete, so a sync app never uploads half a file. If a sync app delivers
files late or out of order, the change clocks (section 4) put them back in order.

### C. driveSCW support

Two levels:

1. **Works already:** a driveSCW drive is a folder, so option B can point at it.
2. **Built-in (free edition included):** the driveSCW installer also installs the shared
   markSCW helper. The extension detects it and offers "Use your driveSCW account". The
   helper talks to the WebDAV server itself, using driveSCW's stored login. The login never passes
   to the extension, and sync keeps working when the drive isn't mounted. It doesn't use one of
   the free edition's mounted-drive slots.

This is mainly a **setup** win. Compare joining a browser:

| | Plain WebDAV | Folder via helper | With driveSCW |
|---|---|---|---|
| Per browser | Type server address, username, app password; approve host access; passphrase | Download + install helper (once per computer); choose folder; passphrase | Click "Use your driveSCW account"; passphrase |
| Firefox / Brave | Same as above | Needs the helper download | Nothing extra |

The helper can also keep the sync passphrase in the operating system's keychain (Windows
Credential Manager, macOS Keychain, Linux Secret Service), the way driveSCW keeps its logins. That
makes "remember on this computer" safe, unlike the extension's own storage (section 5): the
passphrase is entered once per computer instead of once per browser start. Off by default.

A path can't simply be typed in to avoid the helper: browsers give extensions no way to open a
typed file path. Chrome can *read* `file://` addresses if the user enables "Allow access to file
URLs" for the extension, but it can't write them, and Firefox doesn't allow even that.

### What's stored

In one folder (e.g. `markSCW/`), whatever the storage type:

```
markSCW/
  vault.json               salt, key-check value, format version (no bookmarks, not secret)
  devices/<device-id>/     one folder per browser that has joined
    device.enc             which browser this is and when it joined
    log-000001.enc         that browser's changes, encrypted, written once, never edited
    log-000002.enc
    seen.enc               how far this browser has read every other device's log (rewritten
                           only by its owner)
    snap-<time>.enc        a compacted full copy written by this device (section 4)
```

Everything with bookmarks in it is encrypted (section 5). The storage provider sees only file names,
sizes and dates.

---

## 4. How syncing works

**Change log per device.** When you add, edit, move or delete a bookmark, the extension writes the
change to the next file in its own `devices/<this-device>/` folder. No two browsers ever write the
same file, so storage that can't lock files (most of it) is safe.

**Reading.** Every few minutes, and when the browser starts, each browser lists the other devices'
folders, downloads log files it hasn't seen, and applies them in order.

**Conflicts** (two browsers changed the same bookmark before seeing each other's change):

- Each change carries a hybrid logical clock (time plus a counter, ties broken by device ID).
  For the same field of the same bookmark, the later change wins, and every browser agrees on which
  that is.
- Different fields don't conflict: rename in Chrome + move in Firefox = renamed *and* moved.
- **Delete vs edit:** the edit wins and the bookmark comes back (keeping a bookmark is less harmful
  than losing one). The activity log lists it so you can delete it again.
- **Folder deleted in one browser while a bookmark was added to it in another:** the folder is
  restored with only the new bookmark in it, and the activity log says so.
- **Order within a folder** uses fractional positions (each item sits "between" its neighbours),
  so two browsers inserting in the same folder don't scramble each other.

**Deletions are remembered.** A deleted bookmark is kept as a small "deleted" marker (ID + time, no
title or URL) for 180 days, including inside snapshots. Without it, a browser that was offline
during the delete would send the bookmark back.

**Compaction.** Once a device's own logs get long (e.g. 500 changes), it writes a snapshot into its
own folder and, once every *active* device's `seen.enc` shows it has read those logs, deletes its
own old logs. A device never deletes another device's files. A device unseen for 90 days stops
counting as active, so a forgotten laptop can't block cleanup forever. When it comes back, it
rebuilds from the newest snapshot and then replays its own unsent changes on top, by the normal
conflict rules.

**Finding local changes and applying remote ones** (as built in stage 1). The extension keeps a
"shadow": what it left the browser looking like at the end of the last sync, by permanent ID. Each
sync compares the browser's tree with the shadow to find what the user changed (bookmark events
only trigger a sync; they're not trusted as the record of changes). Then it makes the browser match
the synced tree, and the result becomes the new shadow. The extension's own changes therefore
never echo back as new ones, and an edit made while a sync is being applied is still noticed next
time.

**Positions** use variable-length "fractional index" keys: appending stays a few characters long
however many bookmarks are added, and a key can always be made between two others.

**If the local ID table is lost** (extension reinstalled, its data cleared, a browser profile
restored, or Chrome re-downloading its own synced tree with new local IDs), the extension never
invents new UUIDs for existing bookmarks. It goes back through the join step (section 6), which
re-links them. Re-inventing IDs would duplicate every bookmark at once.

---

## 5. Encryption

- On first setup, the user picks a **sync passphrase**. It's needed on each browser that joins.
- The passphrase is turned into a key on the device (PBKDF2-SHA256 with a high iteration count,
  using the browser's built-in WebCrypto; no WebAssembly). The salt goes in `vault.json`, along
  with a small encrypted check value so a wrong passphrase gets a clear "wrong passphrase" message.
- Every file is encrypted with AES-256-GCM using that key.
- **The passphrase can't be recovered.** If it's lost, the synced copy is unreadable, but each
  browser's own bookmarks are untouched, so you can start a new sync from any browser. The setup
  screen says this plainly.
- **Default: asked once per browser start**; the key then lives in session storage only. An opt-in
  "remember on this computer" setting keeps it in the extension's local storage. The setting says
  plainly that this stores the key unencrypted on disk.
- **Changing the passphrase:** one browser re-encrypts a fresh snapshot under the new key and
  starts a new format generation; other browsers ask for the new passphrase on their next sync.

Using WebCrypto instead of a Rust/WASM crypto core keeps this extension plain JavaScript. Builds stay simple and Firefox source review is trivial. (The helper program in
section 3 is a separate small native program.)

---

## 6. Joining a browser: quick join

The first browser you install on becomes the synced copy. Every later browser joins it. The
target is **one screen, one button, no questions** in the normal case, even when the browsers
differ: someone asked to review hundreds of differences will just uninstall.

### Rules that make it automatic

(Stage 1 already matches globally: bookmarks by address anywhere in the tree, folders by a name
unique on both sides, then by contents as a last resort, and leftovers against items deleted in
the sync, so two out-of-date browsers can't each bring back their own copy. A bookmark with the
same title in the same place but a different address is kept twice rather than merged: it's a
"probably the same" item for the review list, since merging could silently replace a real
bookmark's address.)

1. **Never delete during a join; combine.** Everything in this browser that isn't in the synced
   copy is added. The worst possible result is an extra bookmark, never a lost one, and extras are
   what the duplicate finder (section 7) is for.
2. **The synced copy is the reference.** When the same bookmark differs in title or location, the
   synced copy's version is kept, because it's what your other browsers already show. (We can't
   use "newest wins" instead: Chrome doesn't record when a bookmark was last edited, so there's no
   reliable date to compare.) This browser's version is listed in the join report.
3. **Folders are matched first, then bookmarks inside them.**
   - Same name and same place → same folder.
   - Different name or place but mostly the same contents (e.g. 70% or more of the addresses
     match) → the same folder, renamed or moved. It takes the synced copy's name and place.
4. **Bookmarks are matched by address** (normalized: trailing `/`, `http`/`https`, `www.`, and
   tracking parameters like `utm_*` ignored):
   - Same address in matching folders → linked.
   - The address appears once in each browser but in different folders → the same bookmark, moved.
     Linked, synced location kept.
   - The address appears several times on one side → paired up one to one, leftovers added
     (and later shown by the duplicate finder).
5. **Known import folders are recognized.** Edge, Brave and Firefox often contain a folder like
   "Imported from Chrome" or "Imported" holding a copy of another browser's bookmarks. If its
   contents are mostly already in the synced copy, the join screen asks one question about it:
   "Edge has a folder 'Imported from Chrome' with 812 bookmarks you already sync. Remove it?
   [Remove] [Keep]". This is the only question that can appear by default, and the folder goes
   into the backup either way.
6. **Built-in starter bookmarks stay local.** Browsers ship starter bookmarks (Firefox's "Mozilla
   Firefox" folder in the Bookmarks Menu with Get Help, Customize Firefox, Get Involved, About Us;
   similar sets in Edge and Chrome). While unchanged, they're left where they are but not synced,
   so they don't spread to every browser; the join report mentions them. A known list of starter
   addresses per browser drives this. Edited or moved starter bookmarks are treated as the user's.

### What the user sees

> **Join Edge to your bookmarks**
> 1,204 already match · 37 only in Edge (will be added everywhere) ·
> 52 only in your synced bookmarks (will be added to Edge) · 9 differ (the synced version is kept)
>
> **[Join]**   · Show details · More options

- **Join** first saves a backup of this browser's bookmarks (an HTML file the browser can import
  again) and then applies the rules above.
- **Show details** lists every link, addition and difference, read-only, with search.
- **More options:** "Review each difference myself" (the old one-by-one screen, for people who
  want control), "Replace this browser's bookmarks with the synced ones", "Replace the synced copy
  with this browser's".
- **Undo join** stays in the popup for 7 days: it restores the backup and disconnects this browser.
- The differences that were settled automatically go into the activity log, where you can open any
  one and switch it to this browser's version.

### Before joining: other sync tools

Floccus must be turned off before joining: two tools comparing and rewriting one tree is the main
duplicate source this project exists to fix.

The browser's own sync (Chrome sync, Edge sync, Brave Sync, Firefox Sync) is detected where the
browser reports it. Chromium browsers mark synced bookmark folders with `syncing: true` (confirmed
in Brave in stage 0). Elsewhere the user is asked once. Two setups are supported, and the join
screen explains both:

1. **Recommended: markSCW on every browser**, with each browser's own bookmark sync turned off.
   One sync tool per browser, nothing to conflict with.
2. **Bridge: markSCW on one install per browser family**, with that family's own sync carrying
   bookmarks to its other installs (including phones, which markSCW doesn't cover yet).
   - Only one install per family may run markSCW. Devices register in the storage folder with
     their browser family and whether its own sync is on, so a second Brave with Brave Sync on is
     stopped at the join screen: "Another Brave already syncs these bookmarks through Brave Sync.
     Use only one."
   - When the browser's sync re-downloads the tree and gives every bookmark a new local ID, the
     extension sees many removals and creations within seconds. It treats that as "local IDs
     changed", re-links by matching (as in section 4), and creates no changes or duplicates.

---

## 7. Cleaning up existing duplicates

A separate **Find duplicates** screen (never automatic):

- Groups bookmarks with the same address, using the same normalization as section 6. The screen
  shows why two addresses matched.
- Also finds duplicate folders (same name, same parent, overlapping contents), which is how
  Floccus duplicates usually look.
- **One-click fixes for obvious groups:** "212 exact copies (same address, same title, same
  folder): keep one of each" as one button. Only the groups that genuinely differ are shown one by
  one.
- **Apply** shows a summary first, and a backup is saved before anything changes. The result syncs
  everywhere.

---

## 8. Browser differences to handle

| Topic | Chrome / Edge / Brave | Firefox | Plan |
|---|---|---|---|
| Top-level folders | Bookmarks bar, Other bookmarks, Mobile bookmarks | Bookmarks Toolbar, Bookmarks Menu, Other Bookmarks, Mobile Bookmarks | Map to shared roots: **Toolbar**, **Other**, **Menu** (Firefox only), **Mobile**. Chromium: by `folderType` (`bookmarks-bar`, `other`, `mobile`). Firefox: by its fixed root IDs (`toolbar_____`, `unfiled_____`, `menu________`, `mobile______`); Firefox has no `folderType`. Firefox's Menu appears as a folder named "Bookmarks Menu" inside Other on Chromium browsers. The mapping is shown in settings. |
| Separators | Not supported | Supported | Kept in the synced copy; Chromium browsers skip them, so they survive a round trip. |
| Edge "Favorites" naming | Edge calls them favorites | – | Labels only; same API. |
| Chrome account vs device bookmarks (newer Chrome) | Two separate trees when signed in to Chrome sync | – | Sync one tree, chosen in settings (default: the one the bookmarks bar shows). Warn if Chrome's own sync is also on. |
| Managed (company) bookmarks | Read-only folder set by an administrator | Same | Skipped; never synced or changed. |
| Edge Workspaces | Extra top-level folder with no `folderType` (Edge only) | – | Skipped, like any root without a known `folderType`. |
| Folder storage (section 3B) | Folder picker in Chrome & Edge; off by default in Brave | Not available | Helper program where the picker isn't available. |
| Background | Service worker (reaches a chosen folder directly; no offscreen page needed, confirmed in stage 0) | Event page | One codebase; the build script writes a manifest per browser. |
| Sign-in to Google (option D, later) | `identity.launchWebAuthFlow` | `identity.launchWebAuthFlow` | Same call everywhere. |
| Safari | – | – | Not planned (needs a Mac app wrapper and an Apple review). |

Opera and Vivaldi install Chrome Web Store extensions, so they come for free, but they're tested
only on request.

---

## 9. Permissions and privacy

- `bookmarks`: the core of the extension.
- `storage`, `unlimitedStorage`, `alarms`: settings, the local copy of the sync state, periodic
  sync.
- `nativeMessaging`: optional permission, requested only when the user chooses the helper or
  driveSCW.
- `identity`: only once Google Drive (option D) is added.
- Host access **only** to the user's WebDAV address, requested at the moment it's added. No access
  to web pages, so no content scripts and an easy store review.
- The WebDAV app password is stored in the extension's own storage, unencrypted (stage 1). Before
  release: keep it encrypted under the sync key where possible, and tell users to use an app
  password they can revoke rather than their main one.
- No analytics, no tracking, no server of ours. The privacy policy is short: "your bookmarks are
  encrypted on your device and stored only in the storage you chose."
- Firefox data-collection declaration: likely **none**, since nothing goes to us (to confirm when
  submitting; bookmarks going to the user's own storage may still need declaring as
  `browsingActivity`).

---

## 10. Store release

| Store | Cost | Notes |
|---|---|---|
| Chrome Web Store | One-time developer fee (already paid) | Public listing. Also covers Brave, Opera, Vivaldi. |
| Microsoft Edge Add-ons | Free | Same zip. |
| Firefox Add-ons | Free | Listed. Plain JS means source review needs nothing extra. |
| Helper program | Free | Signed installers for Windows, macOS (notarized), Linux (.deb + AppImage), hosted on devscw.com; also bundled in driveSCW. Can reuse the driveSCW signing setup. |

Also needed before release:

- A product page + privacy policy on devscw.com (static pages only).
- **Open source**, public repo from day one, MIT license (its no-warranty clause covers
  liability). The helper is included.
- Store listing name: "markSCW: Bookmark Sync". Name checked 2026-12-03: nothing called markSCW
  in the Chrome or Firefox stores or on GitHub (several unrelated "Mark…" bookmark tools exist).
- Google OAuth verification only when option D is built.

---

## 11. Build stages

| Stage | What | Done when |
|---|---|---|
| **0. Checks** (short) | Dump each browser's bookmark tree shape (including Chrome's account/device split and Edge's import folders). Test the folder picker in Chrome and Edge: does permission survive a restart, and can the background reach the folder through an offscreen page? Test native messaging to a stub helper in all four browsers. | We know exactly which browsers need the helper, and the tree mapping is confirmed. |
| **1. Core sync, WebDAV only** *(built 2026-12-04; real-browser test pending, see TESTING.md)* | IDs, change log, encryption, shadow-based change detection, conflict rules, deleted markers, compaction. Automated tests that replay random edits on 2–3 simulated browsers (including offline periods and a lost ID table) and check they end up identical with no duplicates. | Tests pass; Chrome + Firefox on a real Nextcloud server stay in step through renames, moves, deletes, offline edits. |
| **2. Quick join + backups** | Section 6. Tested against real, differing Chrome and Edge trees, and a deliberately messy Floccus-damaged copy. | Joining a browser that already has a real bookmark collection takes one click, shows correct counts, and creates no duplicates. |
| **3. Folder storage** | Folder-picker adapter (Chrome, Edge), then the helper program + native-messaging adapter (all browsers). Tested on a Dropbox/OneDrive-synced folder and a network share. | Same tests as stage 1 pass on a synced folder. |
| **4. driveSCW support** | driveSCW installs the helper; "Use your driveSCW account" in the extension. Work in the driveSCW repo too. | Firefox + Chrome sync through driveSCW with no separate login. |
| **5. Duplicate finder** | Section 7. | A real Floccus-damaged collection can be reviewed and cleaned. |
| **6. Polish** | Popup (last sync, sync now, errors, undo join), settings, activity log, store screenshots, privacy page. | Ready to submit. |
| **7. Release** | Chrome, Edge, Firefox listings; helper installers. | Public. |
| Later | Google Drive direct (with OAuth verification; start it a few weeks ahead), Dropbox/OneDrive direct if folder storage isn't enough, Android (no general bookmark access for extensions there). | – |

Usable day to day from stage 2 on, with WebDAV/Nextcloud.

---

## 12. Stage 0 results (2026-12-03/04, Windows 11)

| Browser | Layout | Folder picker | Folder from background | After restart | Helper |
|---|---|---|---|---|---|
| Brave 158 | Bar + Other, `folderType` set, `syncing: true` (Brave Sync on) | Not available (off by default) | – | – | Works |
| Chrome 158 | Same as Brave; Chrome sync on | Works | Works directly in the service worker (offscreen also works) | Lapses by default; stays granted after "Allow on every visit" | Works |
| Edge 158 | Favorites bar + Other favorites (`folderType` set), plus a **Workspaces** root with no `folderType`; Edge sync on | Works | Works directly (offscreen also works) | Same as Chrome: stays granted after "Allow on every visit" | Works |
| Firefox 161 | Four roots with fixed IDs, no `folderType`, no `syncing` (Firefox Sync can't be detected; ask once). Only the built-in starter bookmarks present. | Not available | – (event page, no offscreen API) | – | Works |

- No browser gives a "last edited" date for bookmarks (Chromium: `dateAdded`, `dateLastUsed`;
  Firefox: `dateAdded` only), which confirms "the synced copy wins" in section 6.
- The one manifest (`service_worker` + `scripts`, `browser_specific_settings`) loaded in all four.
- Not yet seen in practice: Chrome's separate account/device trees, Firefox separators, and
  "Imported from…" folders (none in this collection). Covered by the stage 1–2 tests instead.

Stage 0 is complete: Chrome and Edge can use a folder directly (after "Allow on every visit");
Brave and Firefox need the helper for folder storage; WebDAV works everywhere.
- Top-level folders can be mapped by `folderType` (`bookmarks-bar`, `other`, `mobile`, `managed`)
  rather than by ID or name. **Only roots with a known `folderType` are synced**; anything else
  (Edge's Workspaces, future browser-specific roots) is skipped.
- The Python stand-in helper took 200–570 ms per message, mostly process start-up. The real
  helper is a compiled program on one long-lived connection (`connectNative`).
- A real collection to test with: 561 bookmarks, 56 folders, 79 addresses saved more than once
  (103 extra copies) from Floccus.

## 13. Decisions so far

- Storage: WebDAV first, then folders (with helper), then driveSCW; Google Drive direct later.
- Passphrase: asked once per browser start by default; "remember" is opt-in.
- Open source from day one, MIT license (helper included).
- No Floccus import; the first browser installed is the starting copy.
- Joining is automatic by default (section 6), with the one-by-one review only as an option.
- driveSCW support works in driveSCW's free edition.
- One shared "markSCW Helper", installed standalone or by driveSCW.

## 14. Open questions

None at the moment.
