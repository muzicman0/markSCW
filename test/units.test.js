import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Clock, parseStamp } from '../extension/src/core/hlc.js';
import { keyBetween } from '../extension/src/core/position.js';
import { State } from '../extension/src/core/state.js';
import { createVault, openVault, seal, unseal } from '../extension/src/core/crypto.js';
import { longestIncreasing } from '../extension/src/core/local.js';

test('clock stamps always increase and follow remote clocks', () => {
  let t = 1000;
  const a = new Clock('aaa', { now: () => t });
  const s1 = a.tick();
  const s2 = a.tick();
  assert.ok(s2 > s1, 'same millisecond still increases');
  const b = new Clock('bbb', { now: () => t - 500 }); // b's computer is behind
  b.observe(s2);
  assert.ok(b.tick() > s2, 'after seeing a stamp, local stamps sort after it');
  t += 10;
  assert.ok(a.tick() > s2);
  assert.equal(parseStamp(s1).deviceId, 'aaa');
});

test('clock restores from its last stamp', () => {
  const a = new Clock('aaa', { now: () => 5 });
  const last = a.tick();
  const again = new Clock('aaa', { now: () => 1, last });
  assert.ok(again.tick() > last);
});

test('position keys sort between their neighbours, repeatedly', () => {
  let lo = null;
  let hi = null;
  const keys = [];
  for (let i = 0; i < 200; i++) {
    const k = keyBetween(lo, hi);
    if (lo !== null) assert.ok(k > lo);
    if (hi !== null) assert.ok(k < hi);
    keys.push(k);
    if (i % 2) lo = k;
    else hi = k;
  }
  // Appending at the end many times stays short-ish.
  let last = null;
  for (let i = 0; i < 1000; i++) last = keyBetween(last, null);
  assert.ok(last.length <= 4, `key length ${last.length}`);
  let first = null;
  for (let i = 0; i < 1000; i++) first = keyBetween(null, first);
  assert.ok(first.length <= 4, `key length ${first.length}`);
});

test('state: last writer wins per field, in any order', () => {
  const ops = [
    { id: 'x', f: 'title', v: 'A', c: '1' },
    { id: 'x', f: 'title', v: 'B', c: '3' },
    { id: 'x', f: 'url', v: 'u', c: '2' },
  ];
  const s1 = new State();
  const s2 = new State();
  ops.forEach((o) => s1.apply(o));
  [...ops].reverse().forEach((o) => s2.apply(o));
  assert.deepEqual(s1.toJSON(), s2.toJSON());
  assert.equal(s1.items.get('x').title.v, 'B');
});

test('state: an edit the deleter had not seen brings the item back', () => {
  const s = new State();
  s.apply({ id: 'x', f: 'kind', v: 'bookmark', c: '1' });
  s.apply({ id: 'x', f: 'title', v: 'A', c: '1' });
  s.apply({ id: 'x', f: 'del', seen: { kind: '1', title: '1' }, c: '3' });
  assert.ok(s.isDeleted(s.items.get('x')));
  s.apply({ id: 'x', f: 'title', v: 'B', c: '2' }); // concurrent edit, earlier clock than the delete
  assert.ok(!s.isDeleted(s.items.get('x')), 'edit wins over delete');
});

test('longest increasing run', () => {
  assert.deepEqual([...longestIncreasing([0, 1, 2, 3])].sort(), [0, 1, 2, 3]);
  assert.equal(longestIncreasing([3, 0, 1, 2]).size, 3);
  assert.equal(longestIncreasing([]).size, 0);
});

test('encryption: round trip, wrong passphrase, tampering and swapped files', async () => {
  const { vault, key } = await createVault('pass one', { iterations: 1000 });
  assert.ok(!JSON.stringify(vault).includes('pass one'));
  const k2 = await openVault(vault, 'pass one');
  const sealed = await seal(key, 'devices/a/log-000001.enc', { hello: 'world' });
  assert.deepEqual(await unseal(k2, 'devices/a/log-000001.enc', sealed), { hello: 'world' });
  await assert.rejects(openVault(vault, 'pass two'), { code: 'WRONG_PASSPHRASE' });
  const tampered = sealed.slice();
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(unseal(key, 'devices/a/log-000001.enc', tampered), { code: 'CORRUPT' });
  await assert.rejects(unseal(key, 'devices/a/log-000002.enc', sealed), { code: 'CORRUPT' }, 'bound to its path');
});
