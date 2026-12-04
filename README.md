# markSCW: Bookmark Sync

A browser extension that keeps bookmarks the same across Chrome, Edge, Brave, Firefox and other
browsers, without creating duplicates.

- Bookmarks are encrypted on your device before they're stored anywhere.
- They're stored only in storage you choose: a WebDAV server (such as Nextcloud), a folder on your
  computer (including one kept in step by Dropbox, OneDrive, Google Drive or driveSCW), or your
  driveSCW account.
- There's no markSCW server, no account, and no tracking.

**Status:** stage 1 (core sync over WebDAV) is built and tested automatically; real-browser
testing is next. Not ready for everyday use yet. See [PLAN.md](PLAN.md) and
[TESTING.md](TESTING.md).

## Layout

- `extension/`: the browser extension (load this folder unpacked). `extension/src/core/` is the
  sync engine, plain JavaScript with no dependencies.
- `test/`: automated tests (`npm test`, Node 20+).
- `probe/`: the stage 0 test extension (to be removed).

## License

MIT. See [LICENSE](LICENSE).
