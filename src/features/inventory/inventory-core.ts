export type ItemCategory = '食品' | '飲み物' | '日用品';
export type ShoppingFrequency = 'いつも買う' | 'たまに買う' | '一度だけ';
export type AppMode = 'simple' | 'advanced';

export type InventoryItem = {
  id: string;
  name: string;
  category: ItemCategory;
  frequency: ShoppingFrequency;
  inStock: boolean;
  estimatedPrice?: number;
  icon?: string;
};

export type ItemChanges = Pick<InventoryItem, 'name' | 'category' | 'frequency' | 'estimatedPrice' | 'icon'>;

function isInventoryItem(value: unknown): value is InventoryItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<InventoryItem>;
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    (item.category === '食品' || item.category === '飲み物' || item.category === '日用品') &&
    (item.frequency === 'いつも買う' || item.frequency === 'たまに買う' || item.frequency === '一度だけ') &&
    typeof item.inStock === 'boolean'
  );
}

// 古いデータを保ち、形式が壊れている場合は呼び出し元で保存を停止する。
export function decodeInventory(
  saved: string | null,
  defaults: InventoryItem[],
  isPrice: (value: unknown) => value is number
): InventoryItem[] {
  if (saved === null) return defaults;
  const parsed: unknown = JSON.parse(saved);
  if (!Array.isArray(parsed) || !parsed.every(isInventoryItem)) {
    throw new Error('保存データの形式を確認できませんでした。');
  }
  return parsed.map((item) => ({
    ...item,
    estimatedPrice: isPrice(item.estimatedPrice) ? item.estimatedPrice : undefined,
    icon: typeof item.icon === 'string' ? item.icon : undefined,
  }));
}

export function addInventoryItem(items: InventoryItem[], item: InventoryItem): InventoryItem[] {
  return [...items, item];
}

export function updateInventoryItem(items: InventoryItem[], id: string, changes: ItemChanges): InventoryItem[] {
  return items.map((item) => (item.id === id ? { ...item, ...changes } : item));
}

export function removeInventoryItem(items: InventoryItem[], id: string): InventoryItem[] {
  return items.filter((item) => item.id !== id);
}

export function toggleInventoryStock(items: InventoryItem[], id: string): InventoryItem[] {
  return items.map((item) => (item.id === id ? { ...item, inStock: !item.inStock } : item));
}

export function selectShoppingItems(
  items: InventoryItem[],
  query: string,
  matches: (name: string, query: string) => boolean
): InventoryItem[] {
  return items.filter((item) =>
    !item.inStock &&
    (item.category === '食品' || item.category === '飲み物' || item.category === '日用品') &&
    matches(item.name, query)
  );
}

export function summarizeShoppingItems(
  items: InventoryItem[],
  isPrice: (value: unknown) => value is number
): { total: number; unpricedCount: number } {
  return {
    total: items.reduce((total, item) => total + (isPrice(item.estimatedPrice) ? item.estimatedPrice : 0), 0),
    unpricedCount: items.filter((item) => !isPrice(item.estimatedPrice)).length,
  };
}

export function purchaseRemovesItem(item: InventoryItem, mode: AppMode): boolean {
  return mode === 'advanced' && item.frequency === '一度だけ';
}
