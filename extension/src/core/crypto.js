// Encryption with the browser's built-in WebCrypto (also in Node), no extra code shipped.
//
// The sync passphrase is turned into an AES-256-GCM key with PBKDF2-SHA256. vault.json holds the
// salt and an encrypted check value (so a wrong passphrase gets a clear message); it holds no
// bookmarks. Every other file is JSON, gzipped, then encrypted, with its own path as additional
// data so a file can't be swapped for another one under a different name.

import { SyncError } from './errors.js';

const te = new TextEncoder();
const td = new TextDecoder();
const MAGIC = te.encode('MSCW1');
export const DEFAULT_ITERATIONS = 600_000;

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(str) {
  return Uint8Array.from(atob(str), (ch) => ch.charCodeAt(0));
}

export async function deriveKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

async function encryptBytes(key, aad, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, plain));
  const out = new Uint8Array(MAGIC.length + iv.length + ct.length);
  out.set(MAGIC, 0);
  out.set(iv, MAGIC.length);
  out.set(ct, MAGIC.length + iv.length);
  return out;
}

async function decryptBytes(key, aad, bytes) {
  if (bytes.length < MAGIC.length + 12 + 16 || MAGIC.some((b, i) => bytes[i] !== b)) {
    throw new SyncError('CORRUPT', `Not a markSCW file: ${aad}`);
  }
  const iv = bytes.subarray(MAGIC.length, MAGIC.length + 12);
  const ct = bytes.subarray(MAGIC.length + 12);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, ct));
  } catch {
    throw new SyncError('CORRUPT', `Can't decrypt ${aad} (damaged, or written with another passphrase)`);
  }
}

async function transform(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function createVault(passphrase, { iterations = DEFAULT_ITERATIONS } = {}) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, iterations);
  const check = await encryptBytes(key, 'vault-check', te.encode('markSCW'));
  const vault = {
    app: 'markSCW',
    format: 1,
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: toBase64(salt) },
    check: toBase64(check),
  };
  return { vault, key };
}

export async function openVault(vault, passphrase) {
  if (vault?.app !== 'markSCW' || vault.format !== 1 || vault.kdf?.name !== 'PBKDF2-SHA256') {
    throw new SyncError('UNSUPPORTED', 'This sync folder was made by a newer or different version.');
  }
  const key = await deriveKey(passphrase, fromBase64(vault.kdf.salt), vault.kdf.iterations);
  try {
    await decryptBytes(key, 'vault-check', fromBase64(vault.check));
  } catch {
    throw new SyncError('WRONG_PASSPHRASE', 'Wrong passphrase.');
  }
  return key;
}

export async function seal(key, path, obj) {
  const zipped = await transform(te.encode(JSON.stringify(obj)), new CompressionStream('gzip'));
  return encryptBytes(key, path, zipped);
}

export async function unseal(key, path, bytes) {
  const zipped = await decryptBytes(key, path, bytes);
  return JSON.parse(td.decode(await transform(zipped, new DecompressionStream('gzip'))));
}

export async function exportKey(key) {
  return toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

export async function importKey(b64) {
  return crypto.subtle.importKey('raw', fromBase64(b64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}
