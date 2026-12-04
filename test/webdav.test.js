// The WebDAV adapter against a small local WebDAV server (Nextcloud-style replies), then two
// browsers syncing through it.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebDavStorage, parseMultistatus } from '../extension/src/storage/webdav.js';
import { Engine } from '../extension/src/core/engine.js';
import { FakeBrowser, MemoryKV } from './helpers/fake-browser.js';

const USER = 'alice';
const PASSWORD = 'app-password-ü';
const ROOT = `/remote.php/dav/files/${USER}/`;

function davServer({ prefix = 'd' } = {}) {
  const files = new Map(); // path (under ROOT, no leading slash) -> Buffer
  const dirs = new Set(['']);
  const expectedAuth = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`;
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== expectedAuth) return res.writeHead(401).end();
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith(ROOT)) return res.writeHead(404).end();
    const path = decodeURIComponent(url.pathname.slice(ROOT.length)).replace(/\/$/, '');
    const parent = path.split('/').slice(0, -1).join('/');
    const body = Buffer.concat(await req.toArray());
    switch (req.method) {
      case 'MKCOL':
        if (dirs.has(path)) return res.writeHead(405).end();
        if (!dirs.has(parent)) return res.writeHead(409).end();
        dirs.add(path);
        return res.writeHead(201).end();
      case 'PUT':
        if (!dirs.has(parent)) return res.writeHead(409).end();
        files.set(path, body);
        return res.writeHead(201).end();
      case 'GET':
        if (!files.has(path)) return res.writeHead(404).end();
        return res.writeHead(200).end(files.get(path));
      case 'DELETE':
        if (!files.delete(path) && !dirs.delete(path)) return res.writeHead(404).end();
        return res.writeHead(204).end();
      case 'PROPFIND': {
        if (!dirs.has(path)) return res.writeHead(404).end();
        const p = prefix ? `${prefix}:` : '';
        const ns = prefix ? `xmlns:${prefix}="DAV:"` : 'xmlns="DAV:"';
        const entry = (href, isDir) =>
          `<${p}response><${p}href>${href}</${p}href><${p}propstat><${p}prop><${p}resourcetype>${isDir ? `<${p}collection/>` : ''}</${p}resourcetype></${p}prop><${p}status>HTTP/1.1 200 OK</${p}status></${p}propstat></${p}response>`;
        const base = ROOT + (path ? `${path.split('/').map(encodeURIComponent).join('/')}/` : '');
        const children = new Map();
        for (const d of dirs) if (d && d.split('/').slice(0, -1).join('/') === path) children.set(d.split('/').pop(), true);
        for (const f of files.keys()) if (f.split('/').slice(0, -1).join('/') === path) children.set(f.split('/').pop(), false);
        const xml = `<?xml version="1.0"?><${p}multistatus ${ns}>${entry(base, true)}${[...children]
          .map(([name, isDir]) => entry(base + encodeURIComponent(name) + (isDir ? '/' : ''), isDir))
          .join('')}</${p}multistatus>`;
        return res.writeHead(207, { 'Content-Type': 'application/xml' }).end(xml);
      }
      default:
        return res.writeHead(405).end();
    }
  });
  return { server, files, dirs };
}

let dav;
let baseUrl;
before(async () => {
  dav = davServer();
  await new Promise((r) => dav.server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${dav.server.address().port}${ROOT}`;
});
after(() => dav.server.close());

const storage = (folder) => new WebDavStorage({ url: baseUrl, username: USER, password: PASSWORD, folder });

test('webdav: write, read, list, remove, missing files', async () => {
  const s = storage();
  await s.write('devices/abc/log-000001.enc', new Uint8Array([1, 2, 3]));
  await s.write('vault.json', new TextEncoder().encode('{}'));
  assert.deepEqual([...(await s.read('devices/abc/log-000001.enc'))], [1, 2, 3]);
  assert.equal(await s.read('nope.enc'), null);
  assert.deepEqual((await s.list('')).sort((a, b) => a.name.localeCompare(b.name)), [
    { name: 'devices', dir: true },
    { name: 'vault.json', dir: false },
  ]);
  assert.deepEqual(await s.list('devices'), [{ name: 'abc', dir: true }]);
  assert.deepEqual(await s.list('nothing-here'), []);
  await s.remove('devices/abc/log-000001.enc');
  await s.remove('devices/abc/log-000001.enc');
  assert.deepEqual(await s.list('devices/abc'), []);
});

test('webdav: wrong password and unreachable server give clear errors', async () => {
  const bad = new WebDavStorage({ url: baseUrl, username: USER, password: 'nope' });
  await assert.rejects(bad.read('vault.json'), { code: 'AUTH' });
  const gone = new WebDavStorage({ url: 'http://127.0.0.1:1/dav/', username: USER, password: PASSWORD });
  await assert.rejects(gone.read('vault.json'), { code: 'OFFLINE' });
});

test('webdav: reads replies with any namespace prefix', () => {
  const folder = 'https://cloud.example/remote.php/dav/files/a/markSCW/';
  for (const p of ['d:', 'D:', '']) {
    const xml = `<?xml version="1.0"?><${p}multistatus xmlns${p ? `:${p.slice(0, -1)}` : ''}="DAV:">
      <${p}response><${p}href>/remote.php/dav/files/a/markSCW/</${p}href><${p}propstat><${p}prop><${p}resourcetype><${p}collection/></${p}resourcetype></${p}prop></${p}propstat></${p}response>
      <${p}response><${p}href>/remote.php/dav/files/a/markSCW/vault.json</${p}href><${p}propstat><${p}prop><${p}resourcetype/></${p}prop></${p}propstat></${p}response>
      <${p}response><${p}href>https://cloud.example/remote.php/dav/files/a/markSCW/devices/</${p}href><${p}propstat><${p}prop><${p}resourcetype><${p}collection></${p}collection></${p}resourcetype></${p}prop></${p}propstat></${p}response>
      <${p}response><${p}href>/remote.php/dav/files/a/markSCW/a%20b%26c.enc</${p}href><${p}propstat><${p}prop><${p}resourcetype/></${p}prop></${p}propstat></${p}response>
    </${p}multistatus>`;
    assert.deepEqual(parseMultistatus(xml, folder), [
      { name: 'vault.json', dir: false },
      { name: 'devices', dir: true },
      { name: 'a b&c.enc', dir: false },
    ]);
  }
});

test('webdav: two browsers sync through the server', async () => {
  let t = Date.UTC(2026, 11, 3);
  const now = () => (t += 1000);
  const mk = async (flavor, spec, create) => {
    const browser = await new FakeBrowser(flavor).load(spec);
    const engine = new Engine({ storage: storage('markSCW-e2e'), kv: new MemoryKV(), browser, now, options: { iterations: 1000 } });
    await engine.open('pass phrase', { create });
    await engine.join();
    return { browser, engine };
  };
  const a = await mk('chromium', { toolbar: [{ t: 'Docs', u: 'https://docs.example/' }] }, true);
  const b = await mk('firefox', { toolbar: [{ t: 'Docs', u: 'https://docs.example/' }], menu: [{ t: 'Menu item', u: 'https://m/' }] }, false);
  await a.engine.sync();
  const names = (br) => [...br.nodes.values()].map((n) => n.title).sort();
  assert.deepEqual(names(a.browser), ['Bookmarks Menu', 'Docs', 'Menu item']);
  assert.deepEqual(names(b.browser), ['Docs', 'Menu item']);
  // Nothing readable on the server.
  for (const [path, buf] of dav.files) {
    if (path.endsWith('.enc')) assert.ok(!buf.toString('latin1').includes('docs.example'), path);
  }
});
