export type InventoryStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export async function readInventorySnapshot(
  storage: InventoryStorage,
  itemsKey: string,
  modeKey: string
): Promise<{ savedItems: string | null; savedMode: string | null }> {
  const savedItems = await storage.getItem(itemsKey);
  const savedMode = await storage.getItem(modeKey);
  return { savedItems, savedMode };
}

export type SaveRequest = {
  id: number;
  promise: Promise<void>;
};

// 全キーの書込みを順番に行い、一時的な失敗には同じ値でもう一度だけ試す。
// 手動再試行はそのキーの最新値を使い、古い要求の失敗通知は世代番号で見分ける。
export function createSaveQueue(storage: Pick<InventoryStorage, 'setItem'>) {
  let tail: Promise<void> = Promise.resolve();
  const latest = new Map<string, string>();
  const revisions = new Map<string, number>();

  function schedule(key: string, value: string): Promise<void> {
    const operation = tail.then(async () => {
      try {
        await storage.setItem(key, value);
      } catch {
        await storage.setItem(key, value);
      }
    });
    tail = operation.catch(() => undefined);
    return operation;
  }

  function createRequest(key: string, value: string): SaveRequest {
    latest.set(key, value);
    const id = (revisions.get(key) ?? 0) + 1;
    revisions.set(key, id);
    return { id, promise: schedule(key, value) };
  }

  function retryRequest(key: string): SaveRequest {
    const value = latest.get(key);
    if (value === undefined) {
      return {
        id: -1,
        promise: Promise.reject(new Error('再試行する保存データがありません。')),
      };
    }
    return createRequest(key, value);
  }

  return {
    enqueue(key: string, value: string): Promise<void> {
      return createRequest(key, value).promise;
    },
    enqueueTracked(key: string, value: string): SaveRequest {
      return createRequest(key, value);
    },
    retry(key: string): Promise<void> {
      return retryRequest(key).promise;
    },
    retryTracked(key: string): SaveRequest {
      return retryRequest(key);
    },
    isCurrent(key: string, id: number): boolean {
      return revisions.get(key) === id;
    },
  };
}
