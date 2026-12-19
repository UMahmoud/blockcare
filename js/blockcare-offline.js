'use strict';

/**
 * BlockCare Offline Engine (IndexedDB drafts + mutation queue + auto-sync).
 * Ensures clinics in low-connectivity Northwest Nigeria never lose patient intake
 * or consultation notes when clinic internet drops.
 */
(function (global) {
  const DB_NAME = 'blockcare-offline-db';
  const DB_VERSION = 1;
  const SIM_OFFLINE_KEY = 'blockcare_simulate_offline';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('drafts')) {
          db.createObjectStore('drafts', { keyPath: 'formId' });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          const store = db.createObjectStore('syncQueue', { keyPath: 'clientMutationId' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const result = fn(store);
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
      tx.onerror = () => reject(tx.error);
    });
  }

  function isSimulatedOffline() {
    return localStorage.getItem(SIM_OFFLINE_KEY) === 'true';
  }

  function setSimulatedOffline(flag) {
    localStorage.setItem(SIM_OFFLINE_KEY, flag ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('blockcare:connectivity-changed'));
    if (!flag && navigator.onLine) {
      BlockCareOffline.syncQueue();
    }
  }

  function isOnline() {
    return navigator.onLine && !isSimulatedOffline();
  }

  function generateMutationId() {
    if (crypto && crypto.randomUUID) return 'mut-' + crypto.randomUUID();
    return 'mut-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  const BlockCareOffline = {
    isOnline,
    isSimulatedOffline,
    setSimulatedOffline,

    async saveDraft(formId, data) {
      await withStore('drafts', 'readwrite', (store) =>
        store.put({
          formId,
          data,
          updatedAt: new Date().toISOString(),
        })
      );
    },

    async loadDraft(formId) {
      return withStore('drafts', 'readonly', (store) => store.get(formId));
    },

    async clearDraft(formId) {
      await withStore('drafts', 'readwrite', (store) => store.delete(formId));
    },

    async enqueueMutation({ type, payload, actor, summary }) {
      const item = {
        clientMutationId: generateMutationId(),
        type,
        payload,
        actor,
        summary: summary || type,
        createdAt: new Date().toISOString(),
        retries: 0,
        lastError: null,
      };
      await withStore('syncQueue', 'readwrite', (store) => store.put(item));
      window.dispatchEvent(new CustomEvent('blockcare:queue-changed'));

      if ('serviceWorker' in navigator && 'SyncManager' in window) {
        navigator.serviceWorker.ready
          .then((reg) => reg.sync.register('blockcare-sync-queue'))
          .catch(() => {});
      }
      return item;
    },

    async getQueuedMutations() {
      const items = await withStore('syncQueue', 'readonly', (store) => store.getAll());
      return (items || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async removeMutation(clientMutationId) {
      await withStore('syncQueue', 'readwrite', (store) => store.delete(clientMutationId));
      window.dispatchEvent(new CustomEvent('blockcare:queue-changed'));
    },

    async updateMutationError(clientMutationId, errorMsg) {
      const existing = await withStore('syncQueue', 'readonly', (store) =>
        store.get(clientMutationId)
      );
      if (!existing) return;
      existing.retries = (existing.retries || 0) + 1;
      existing.lastError = errorMsg;
      await withStore('syncQueue', 'readwrite', (store) => store.put(existing));
      window.dispatchEvent(new CustomEvent('blockcare:queue-changed'));
    },

    async syncQueue() {
      if (!isOnline()) {
        return { synced: 0, failed: 0, offline: true };
      }

      const queued = await this.getQueuedMutations();
      if (!queued.length) return { synced: 0, failed: 0, offline: false };

      try {
        const res = await fetch('/api/sync/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mutations: queued }),
        });

        if (!res.ok) {
          throw new Error(`Sync HTTP ${res.status}`);
        }

        const data = await res.json();
        let synced = 0;
        let failed = 0;

        for (const r of data.results || []) {
          if (r.ok) {
            await this.removeMutation(r.clientMutationId);
            synced++;
          } else {
            await this.updateMutationError(r.clientMutationId, r.error || 'Sync failed');
            failed++;
          }
        }

        window.dispatchEvent(
          new CustomEvent('blockcare:synced', { detail: { synced, failed, results: data.results } })
        );
        return { synced, failed, offline: false };
      } catch (err) {
        return { synced: 0, failed: queued.length, error: err.message };
      }
    },

    async registerServiceWorker() {
      if (!('serviceWorker' in navigator)) return;
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event.data && event.data.type === 'TRIGGER_SYNC') {
            this.syncQueue();
          }
        });
        return reg;
      } catch (err) {
        console.warn('Service worker registration skipped:', err.message);
      }
    },
  };

  window.addEventListener('online', () => {
    window.dispatchEvent(new CustomEvent('blockcare:connectivity-changed'));
    BlockCareOffline.syncQueue();
  });

  window.addEventListener('offline', () => {
    window.dispatchEvent(new CustomEvent('blockcare:connectivity-changed'));
  });

  global.BlockCareOffline = BlockCareOffline;
})(window);
