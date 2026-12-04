// WebDAV storage (Nextcloud, ownCloud, NAS boxes, hosting). Uses only fetch, so it runs in a
// service worker; the multistatus XML is read with patterns because service workers have no
// DOMParser. Files live in one folder (default "markSCW") under the address the user gives, e.g.
// https://cloud.example.com/remote.php/dav/files/<user>/

import { SyncError } from '../core/errors.js';

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>';

const te = new TextEncoder();
const encodePath = (path) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

function basicAuth(username, password) {
  const bytes = te.encode(`${username}:${password}`);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return `Basic ${btoa(s)}`;
}

const decodeXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// Entries of a PROPFIND Depth: 1 reply, without the folder itself.
export function parseMultistatus(xml, folderUrl) {
  const folderPath = new URL(folderUrl).pathname.replace(/\/?$/, '/');
  const out = [];
  const responses = xml.matchAll(/<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response\s*>/g);
  for (const [, block] of responses) {
    const href = /<(?:[\w.-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?href\s*>/.exec(block)?.[1];
    if (!href) continue;
    const path = new URL(decodeXml(href.trim()), folderUrl).pathname;
    const normalized = path.replace(/\/?$/, '/');
    if (decodeURIComponent(normalized) === decodeURIComponent(folderPath)) continue;
    const dir = /<(?:[\w.-]+:)?collection\s*\/>|<(?:[\w.-]+:)?collection\s*>\s*<\//.test(block);
    const name = decodeURIComponent(path.replace(/\/$/, '').split('/').pop());
    out.push({ name, dir });
  }
  return out;
}

export class WebDavStorage {
  constructor({ url, username, password, folder = 'markSCW', fetch: fetchFn = (...a) => globalThis.fetch(...a) }) {
    this.base = `${url.replace(/\/?$/, '/')}${encodePath(folder)}/`;
    this.auth = basicAuth(username, password);
    this.fetch = fetchFn;
    this.knownDirs = new Set();
  }

  url(path) {
    return this.base + encodePath(path);
  }

  async #request(method, url, { headers = {}, body } = {}) {
    let res;
    try {
      res = await this.fetch(url, {
        method,
        body,
        headers: { Authorization: this.auth, ...headers },
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (e) {
      throw new SyncError('OFFLINE', `Can't reach the WebDAV server: ${e.message}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new SyncError('AUTH', 'The WebDAV server refused the username or password.');
    }
    return res;
  }

  #fail(method, res) {
    throw new SyncError('SERVER', `WebDAV ${method} failed: ${res.status} ${res.statusText}`);
  }

  async list(dir) {
    const url = `${this.url(dir)}/`.replace(/\/\/$/, '/');
    const res = await this.#request('PROPFIND', url, {
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
    });
    if (res.status === 404) return [];
    if (res.status !== 207) this.#fail('PROPFIND', res);
    return parseMultistatus(await res.text(), url);
  }

  async read(path) {
    const res = await this.#request('GET', this.url(path));
    if (res.status === 404) return null;
    if (!res.ok) this.#fail('GET', res);
    return new Uint8Array(await res.arrayBuffer());
  }

  async write(path, bytes) {
    const dir = path.split('/').slice(0, -1).join('/');
    await this.#ensureDir(dir);
    let res = await this.#put(path, bytes);
    if (res.status === 404 || res.status === 409) {
      // The folder vanished (removed elsewhere): make it again and retry once.
      this.knownDirs.clear();
      await this.#ensureDir(dir);
      res = await this.#put(path, bytes);
    }
    if (!res.ok) this.#fail('PUT', res);
  }

  #put(path, bytes) {
    return this.#request('PUT', this.url(path), {
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
  }

  async remove(path) {
    const res = await this.#request('DELETE', this.url(path));
    if (res.status === 404 || res.ok) return;
    this.#fail('DELETE', res);
  }

  async #ensureDir(dir) {
    const parts = dir.split('/').filter(Boolean);
    for (let i = 0; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/');
      if (this.knownDirs.has(sub)) continue;
      const res = await this.#request('MKCOL', `${this.url(sub)}/`.replace(/\/\/$/, '/'));
      // 201 created; 405 already exists.
      if (res.status !== 201 && res.status !== 405 && !res.ok) this.#fail('MKCOL', res);
      this.knownDirs.add(sub);
    }
  }
}
