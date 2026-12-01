import assert from 'node:assert/strict';
import test from 'node:test';
import { createSaveQueue, readInventorySnapshot } from '../src/features/inventory/inventory-persistence.ts';
import { decodeInventory, toggleInventoryStock } from '../src/features/inventory/inventory-core.ts';
import { isEstimatedPrice } from '../src/features/inventory/item-fields.ts';

const ITEMS = 'test/items';
const MODE = 'test/mode';

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const calls = [];
  return {
    values, calls,
    async getItem(key) { calls.push(['read', key]); return values.has(key) ? values.get(key) : null; },
    async setItem(key, value) { calls.push(['write', key, value]); values.set(key, value); },
  };
}

test('load reads both keys in order from an isolated storage', async () => {
  const storage = fakeStorage({ [ITEMS]: '[]', [MODE]: 'advanced' });
  assert.deepEqual(await readInventorySnapshot(storage, ITEMS, MODE), { savedItems: '[]', savedMode: 'advanced' });
  assert.deepEqual(storage.calls, [['read', ITEMS], ['read', MODE]]);
});

test('missing values return null and read failures propagate without writing', async () => {
  const storage = fakeStorage();
  assert.deepEqual(await readInventorySnapshot(storage, ITEMS, MODE), { savedItems: null, savedMode: null });
  storage.getItem = async () => { throw new Error('read failed'); };
  await assert.rejects(readInventorySnapshot(storage, ITEMS, MODE), /read failed/);
  assert.equal(storage.calls.filter(([kind]) => kind === 'write').length, 0);
});

test('a corrupted saved value is rejected and never replaced during loading', async () => {
  const storage = fakeStorage({ [ITEMS]: '{broken', [MODE]: 'simple' });
  const snapshot = await readInventorySnapshot(storage, ITEMS, MODE);
  assert.throws(() => decodeInventory(snapshot.savedItems, [], isEstimatedPrice));
  assert.equal(storage.values.get(ITEMS), '{broken');
  assert.equal(storage.calls.filter(([kind]) => kind === 'write').length, 0);
});

test('a transient write failure is retried with the same value', async () => {
  const storage = fakeStorage();
  const write = storage.setItem;
  let attempts = 0;
  storage.setItem = async (key, value) => {
    attempts++;
    if (attempts === 1) throw new Error('temporary');
    await write(key, value);
  };
  await createSaveQueue(storage).enqueue(ITEMS, 'value');
  assert.equal(attempts, 2);
  assert.equal(storage.values.get(ITEMS), 'value');
});

test('a persistent failure is reported and the identical value can be retried later', async () => {
  const storage = fakeStorage();
  const write = storage.setItem;
  let fail = true;
  storage.setItem = async (key, value) => {
    if (fail) throw new Error('full');
    await write(key, value);
  };
  const queue = createSaveQueue(storage);
  await assert.rejects(queue.enqueue(ITEMS, 'same value'), /full/);
  assert.equal(storage.values.has(ITEMS), false);
  fail = false;
  await queue.retry(ITEMS);
  assert.equal(storage.values.get(ITEMS), 'same value');
});

test('a failure on one key does not block the next key', async () => {
  const storage = fakeStorage();
  const write = storage.setItem;
  storage.setItem = async (key, value) => {
    if (key === ITEMS) throw new Error('failed');
    await write(key, value);
  };
  const queue = createSaveQueue(storage);
  const first = queue.enqueue(ITEMS, 'items');
  const second = queue.enqueue(MODE, 'advanced');
  await assert.rejects(first, /failed/);
  await second;
  assert.equal(storage.values.get(MODE), 'advanced');
});

test('rapid writes complete in enqueue order, even when the first write is slow', async () => {
  const storage = fakeStorage();
  const write = storage.setItem;
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  storage.setItem = async (key, value) => {
    if (value === 'first') await wait;
    await write(key, value);
  };
  const queue = createSaveQueue(storage);
  const first = queue.enqueue(ITEMS, 'first');
  const second = queue.enqueue(ITEMS, 'second');
  const third = queue.enqueue(MODE, 'advanced');
  release();
  await Promise.all([first, second, third]);
  assert.deepEqual(storage.calls.map(([, key, value]) => [key, value]), [
    [ITEMS, 'first'], [ITEMS, 'second'], [MODE, 'advanced'],
  ]);
  assert.equal(storage.values.get(ITEMS), 'second');
});

test('manual retry uses the latest requested value and cannot restore an older state', async () => {
  const storage = fakeStorage();
  const write = storage.setItem;
  storage.setItem = async (key, value) => {
    if (value === 'old') throw new Error('old failed');
    await write(key, value);
  };
  const queue = createSaveQueue(storage);
  const old = queue.enqueue(ITEMS, 'old');
  const latest = queue.enqueue(ITEMS, 'new');
  await assert.rejects(old, /old failed/);
  await latest;
  await queue.retry(ITEMS);
  assert.equal(storage.values.get(ITEMS), 'new');
});

test('retry without an earlier value fails without writing', async () => {
  const storage = fakeStorage();
  await assert.rejects(createSaveQueue(storage).retry(ITEMS), /再試行/);
  assert.equal(storage.calls.length, 0);
});

test('saved inventory round-trips after a stock change and simulated reload', async () => {
  const storage = fakeStorage();
  const queue = createSaveQueue(storage);
  const before = [{ id: 'milk', name: '牛乳', category: '飲み物', frequency: 'いつも買う', inStock: true, icon: '🥛', estimatedPrice: 200 }];
  const after = toggleInventoryStock(before, 'milk');
  await queue.enqueue(ITEMS, JSON.stringify(after));
  await queue.enqueue(MODE, 'advanced');
  const snapshot = await readInventorySnapshot(storage, ITEMS, MODE);
  assert.deepEqual(decodeInventory(snapshot.savedItems, [], isEstimatedPrice), after);
  assert.equal(snapshot.savedMode, 'advanced');
});
