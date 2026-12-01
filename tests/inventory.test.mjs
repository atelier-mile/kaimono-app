import assert from 'node:assert/strict';
import test from 'node:test';

import { isEstimatedPrice } from '../src/features/inventory/item-fields.ts';
import { matchesItemName } from '../src/features/inventory/shopping-search.ts';
import {
  addInventoryItem, decodeInventory, purchaseRemovesItem, removeInventoryItem,
  selectShoppingItems, summarizeShoppingItems, toggleInventoryStock, updateInventoryItem,
} from '../src/features/inventory/inventory-core.ts';

const item = (id, changes = {}) => ({
  id, name: id, category: '食品', frequency: 'いつも買う', inStock: true, ...changes,
});

test('add, edit and delete affect only the selected item and preserve stock', () => {
  const first = item('rice', { name: 'お米', inStock: false, icon: '🍚', estimatedPrice: 500 });
  const original = [first];
  const added = addInventoryItem(original, item('milk', { name: '牛乳', category: '飲み物' }));
  const updated = updateInventoryItem(added, 'rice', {
    name: '玄米', category: '食品', frequency: 'たまに買う', estimatedPrice: 600, icon: '🍚',
  });
  assert.equal(updated[0].inStock, false);
  assert.equal(updated[0].estimatedPrice, 600);
  assert.equal(updated[1], added[1]);
  assert.deepEqual(removeInventoryItem(updated, 'rice').map((x) => x.id), ['milk']);
  assert.deepEqual(original, [first]);
  assert.equal(first.name, 'お米');
});

test('unknown item ids do not change the contents', () => {
  const original = [item('one')];
  const changes = { name: '別', category: '日用品', frequency: '一度だけ' };
  assert.deepEqual(updateInventoryItem(original, 'missing', changes), original);
  assert.deepEqual(removeInventoryItem(original, 'missing'), original);
  assert.deepEqual(toggleInventoryStock(original, 'missing'), original);
});

test('repeated stock toggles are independent and do not mutate original items', () => {
  const original = [item('rice'), item('milk', { inStock: false })];
  let current = original;
  for (let i = 0; i < 101; i++) current = toggleInventoryStock(current, 'rice');
  assert.equal(current[0].inStock, false);
  assert.equal(current[1].inStock, false);
  assert.equal(original[0].inStock, true);
  assert.equal(toggleInventoryStock(current, 'rice')[0].inStock, true);
});

test('shopping selection, search and totals include only visible missing items', () => {
  const items = [
    item('milk', { name: '牛乳', category: '飲み物', inStock: false, estimatedPrice: 250 }),
    item('soy', { name: '豆乳', category: '飲み物', inStock: false }),
    item('rice', { name: 'お米', inStock: true, estimatedPrice: 1000 }),
    item('free', { name: '無料の牛乳', inStock: false, estimatedPrice: 0 }),
  ];
  const milk = selectShoppingItems(items, '牛乳', matchesItemName);
  assert.deepEqual(milk.map((x) => x.id), ['milk', 'free']);
  assert.deepEqual(summarizeShoppingItems(milk, isEstimatedPrice), { total: 250, unpricedCount: 0 });
  const all = selectShoppingItems(items, '', matchesItemName);
  assert.deepEqual(summarizeShoppingItems(all, isEstimatedPrice), { total: 250, unpricedCount: 1 });
  assert.deepEqual(selectShoppingItems(items, '洗剤', matchesItemName), []);
  assert.deepEqual(items.map((x) => x.inStock), [false, false, true, false]);
});

test('purchase removes one-time items only in advanced mode', () => {
  const one = item('one', { frequency: '一度だけ', inStock: false });
  const regular = item('regular', { inStock: false });
  assert.equal(purchaseRemovesItem(one, 'advanced'), true);
  assert.equal(purchaseRemovesItem(one, 'simple'), false);
  assert.equal(purchaseRemovesItem(regular, 'advanced'), false);
  const items = [one, regular];
  const afterOne = purchaseRemovesItem(one, 'advanced')
    ? removeInventoryItem(items, one.id) : toggleInventoryStock(items, one.id);
  const afterRegular = purchaseRemovesItem(regular, 'advanced')
    ? removeInventoryItem(afterOne, regular.id) : toggleInventoryStock(afterOne, regular.id);
  assert.deepEqual(afterRegular.map((x) => [x.id, x.inStock]), [['regular', true]]);
});

test('load accepts old records and preserves empty saved arrays', () => {
  const old = item('old', { name: '牛乳', inStock: false });
  const decoded = decodeInventory(JSON.stringify([old]), [], isEstimatedPrice);
  assert.equal(decoded[0].name, '牛乳');
  assert.equal(decoded[0].estimatedPrice, undefined);
  assert.equal(decoded[0].icon, undefined);
  assert.deepEqual(decodeInventory('[]', [old], isEstimatedPrice), []);
  assert.deepEqual(decodeInventory(null, [old], isEstimatedPrice), [old]);
});

test('invalid optional fields are ignored without discarding valid items', () => {
  const decoded = decodeInventory(JSON.stringify([item('x', { estimatedPrice: -5, icon: 42 })]), [], isEstimatedPrice);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].estimatedPrice, undefined);
  assert.equal(decoded[0].icon, undefined);
  assert.equal(decoded[0].name, 'x');
});

test('malformed or structurally invalid inventory is rejected', () => {
  for (const saved of ['{', '{}', '[null]', JSON.stringify([item('x', { inStock: 'yes' })])]) {
    assert.throws(() => decodeInventory(saved, [], isEstimatedPrice));
  }
});
