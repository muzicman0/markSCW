// Errors the sync engine raises on purpose, each with a stable code the UI can act on.
export class SyncError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
  }
}

// Storage problems (offline, sign-in, server errors) leave local bookmarks usable; sync retries later.
export const STORAGE_CODES = new Set(['OFFLINE', 'AUTH', 'SERVER']);
export const isStorageError = (e) => e instanceof SyncError && STORAGE_CODES.has(e.code);
