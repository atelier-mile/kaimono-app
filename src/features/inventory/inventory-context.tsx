import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert } from 'react-native';

import { isEstimatedPrice } from './item-fields';

import {
  addInventoryItem, decodeInventory, removeInventoryItem, toggleInventoryStock, updateInventoryItem,
  type AppMode, type InventoryItem,
} from './inventory-core';
import { createSaveQueue, readInventorySnapshot } from './inventory-persistence';

export type { AppMode, InventoryItem, ItemCategory, ShoppingFrequency } from './inventory-core';

type InventoryContextValue = {
  items: InventoryItem[];
  isReady: boolean;
  mode: AppMode;
  setMode: (mode: AppMode) => void;
  addItem: (item: Omit<InventoryItem, 'id' | 'inStock'>) => void;
  updateItem: (itemId: string, changes: Pick<InventoryItem, 'name' | 'category' | 'frequency' | 'estimatedPrice' | 'icon'>) => void;
  removeItem: (itemId: string) => void;
  toggleStock: (itemId: string) => void;
};

const STORAGE_KEY = '@kaimono-app/inventory-items-v1';
const MODE_STORAGE_KEY = '@kaimono-app/display-mode-v1';

const startingItems: InventoryItem[] = [
  { id: 'rice', name: 'お米', category: '食品', frequency: 'いつも買う', inStock: true },
  { id: 'eggs', name: 'たまご', category: '食品', frequency: 'いつも買う', inStock: true },
  { id: 'bread', name: '食パン', category: '食品', frequency: 'たまに買う', inStock: false },
  { id: 'milk', name: '牛乳', category: '飲み物', frequency: 'いつも買う', inStock: false },
  { id: 'tea', name: 'お茶', category: '飲み物', frequency: 'たまに買う', inStock: true },
  { id: 'tissue', name: 'ティッシュ', category: '日用品', frequency: 'いつも買う', inStock: false },
  { id: 'detergent', name: '洗剤', category: '日用品', frequency: 'たまに買う', inStock: true },
];

function reportSaveFailure(queue: ReturnType<typeof createSaveQueue>, key: string, requestId: number) {
  if (!queue.isCurrent(key, requestId)) return;
  const isInventory = key === STORAGE_KEY;
  Alert.alert(
    isInventory ? '品物を保存できません' : '設定を保存できません',
    '変更はまだ保存されていません。空き容量などを確認して再試行してください。',
    [
      { text: 'あとで', style: 'cancel' },
      {
        text: '再試行',
        onPress: () => {
          const retry = queue.retryTracked(key);
          void retry.promise.catch(() => reportSaveFailure(queue, key, retry.id));
        },
      },
    ]
  );
}

const InventoryContext = createContext<InventoryContextValue | null>(null);

export function InventoryProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<InventoryItem[]>(startingItems);
  const [mode, setMode] = useState<AppMode>('simple');
  const [isReady, setIsReady] = useState(false);
  const [canSave, setCanSave] = useState(false);
  const savedInventory = useRef('');
  const savedDisplayMode = useRef<AppMode>('simple');
  const saveQueue = useRef(createSaveQueue(AsyncStorage));



  useEffect(() => {
    let isActive = true;

    async function loadItems() {
      try {
        const { savedItems, savedMode } = await readInventorySnapshot(AsyncStorage, STORAGE_KEY, MODE_STORAGE_KEY);
        if (savedMode === 'simple' || savedMode === 'advanced') {
          if (isActive) setMode(savedMode);
          savedDisplayMode.current = savedMode;
        }
        const loadedItems = decodeInventory(savedItems, startingItems, isEstimatedPrice);
        if (isActive) {
          savedInventory.current = JSON.stringify(loadedItems);
          setItems(loadedItems);
          setCanSave(true);
        }
      } catch {
        if (isActive) {
          setItems([]);
          Alert.alert('保存データを読み込めません', '元のデータは保持しています。上書きを防ぐため変更は保存しません。アプリを開き直してください。');
        }
      } finally {
        if (isActive) setIsReady(true);
      }
    }

    void loadItems();
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    if (!isReady || !canSave || mode === savedDisplayMode.current) return;
    savedDisplayMode.current = mode;
    const request = saveQueue.current.enqueueTracked(MODE_STORAGE_KEY, mode);
    void request.promise.catch(() => reportSaveFailure(saveQueue.current, MODE_STORAGE_KEY, request.id));
  }, [mode, isReady, canSave]);

  useEffect(() => {
    const serialized = JSON.stringify(items);
    if (!isReady || !canSave || serialized === savedInventory.current) return;
    savedInventory.current = serialized;
    // 連続操作でも古い書き込みが後から完了しないよう順番に保存する。
    const request = saveQueue.current.enqueueTracked(STORAGE_KEY, serialized);
    void request.promise.catch(() => reportSaveFailure(saveQueue.current, STORAGE_KEY, request.id));
  }, [items, isReady, canSave]);

  function addItem(item: Omit<InventoryItem, 'id' | 'inStock'>) {
    if (!canSave) return;
    const newItem: InventoryItem = {
      ...item,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      inStock: true,
    };
    setItems((currentItems) => addInventoryItem(currentItems, newItem));
  }

  function updateItem(
    itemId: string,
    changes: Pick<InventoryItem, 'name' | 'category' | 'frequency' | 'estimatedPrice' | 'icon'>
  ) {
    if (!canSave) return;
    setItems((currentItems) => updateInventoryItem(currentItems, itemId, changes));
  }

  function removeItem(itemId: string) {
    if (!canSave) return;
    setItems((currentItems) => removeInventoryItem(currentItems, itemId));
  }

  function toggleStock(itemId: string) {
    if (!canSave) return;
    setItems((currentItems) => toggleInventoryStock(currentItems, itemId));
  }

  return (
    <InventoryContext.Provider
      value={{ items, isReady, mode, setMode, addItem, updateItem, removeItem, toggleStock }}>
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory() {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('在庫の情報を読み込めませんでした。');
  }
  return context;
}
