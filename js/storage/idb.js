/* ============================================================
 * IndexedDB 存档：文档与图片资源
 * 模块：js/storage/idb.js（2.0-M2-2 新增）
 *
 * 约束：
 * - 不抛异常：不可用 / 失败统一返回 null 或 false，由调用方降级到 localStorage；
 * - 图片资源以 Blob 存储，按内容哈希做 id，重复保存不会新增副本；
 * - 只做存取，不做压缩与序列化。
 * ============================================================ */

const DB_NAME = 'ppter-deck';
const DB_VERSION = 1;
const STORE_DOCS = 'docs';
const STORE_ASSETS = 'assets';

/** 单例连接 */
let dbPromise = null;

/** 是否可用（首次打开后确定） */
let usable = false;

/**
 * 打开数据库（幂等）
 * @returns {Promise<IDBDatabase|null>} 连接
 */
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(function (resolve) {
    let request = null;
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        resolve(null);
        return;
      }
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = function () {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_DOCS)) db.createObjectStore(STORE_DOCS);
      if (!db.objectStoreNames.contains(STORE_ASSETS)) db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
    };
    request.onsuccess = function () {
      usable = true;
      resolve(request.result);
    };
    request.onerror = function () {
      usable = false;
      resolve(null);
    };
    request.onblocked = function () {
      usable = false;
      resolve(null);
    };
  });
  return dbPromise;
}

/**
 * 初始化：预打开数据库
 * @returns {Promise<boolean>} 是否可用
 */
async function idbInit() {
  await openDb();
  return usable;
}

/**
 * 当前是否可用
 * @returns {boolean} 可用
 */
function idbReady() {
  return usable;
}

/**
 * 执行一次事务
 * @param {string} store 表名
 * @param {string} mode readonly | readwrite
 * @param {Function} run 事务回调
 * @returns {Promise<*>} 结果
 */
async function withStore(store, mode, run) {
  const db = await openDb();
  if (!db) return null;
  return new Promise(function (resolve) {
    let tx = null;
    try {
      tx = db.transaction(store, mode);
    } catch (err) {
      resolve(null);
      return;
    }
    let result = null;
    tx.oncomplete = function () { resolve(result); };
    tx.onerror = function () { resolve(null); };
    tx.onabort = function () { resolve(null); };
    try {
      result = run(tx.objectStore(store));
    } catch (err) {
      resolve(null);
    }
  });
}

/**
 * 读取文档
 * @param {string} key 键
 * @returns {Promise<object|null>} 文档
 */
async function idbGetDoc(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise(function (resolve) {
    let value = null;
    let tx = null;
    try {
      tx = db.transaction(STORE_DOCS, 'readonly');
      const request = tx.objectStore(STORE_DOCS).get(key);
      request.onsuccess = function () { value = request.result || null; };
    } catch (err) {
      resolve(null);
      return;
    }
    tx.oncomplete = function () { resolve(value); };
    tx.onerror = function () { resolve(null); };
  });
}

/**
 * 写入文档
 * @param {string} key 键
 * @param {object} value 值（可结构化克隆）
 * @returns {Promise<boolean>} 是否成功
 */
async function idbPutDoc(key, value) {
  const db = await openDb();
  if (!db) return false;
  return new Promise(function (resolve) {
    let ok = true;
    let tx = null;
    try {
      tx = db.transaction(STORE_DOCS, 'readwrite');
      tx.objectStore(STORE_DOCS).put(value, key);
    } catch (err) {
      resolve(false);
      return;
    }
    tx.oncomplete = function () { resolve(ok); };
    tx.onerror = function () { ok = false; resolve(false); };
    tx.onabort = function () { resolve(false); };
  });
}

/**
 * 读取图片资源
 * @param {string} id 资源 id
 * @returns {Promise<object|null>} {id, blob, mime, width, height, bytes}
 */
async function idbGetAsset(id) {
  const db = await openDb();
  if (!db || !id) return null;
  return new Promise(function (resolve) {
    let value = null;
    let tx = null;
    try {
      tx = db.transaction(STORE_ASSETS, 'readonly');
      const request = tx.objectStore(STORE_ASSETS).get(id);
      request.onsuccess = function () { value = request.result || null; };
    } catch (err) {
      resolve(null);
      return;
    }
    tx.oncomplete = function () { resolve(value); };
    tx.onerror = function () { resolve(null); };
  });
}

/**
 * 批量写入图片资源
 * @param {Array} assets [{id, blob, mime, width, height, bytes}]
 * @returns {Promise<number>} 成功写入数量
 */
async function idbPutAssets(assets) {
  const list = Array.isArray(assets) ? assets : [];
  if (!list.length) return 0;
  const db = await openDb();
  if (!db) return 0;
  return new Promise(function (resolve) {
    let count = 0;
    let tx = null;
    try {
      tx = db.transaction(STORE_ASSETS, 'readwrite');
      const store = tx.objectStore(STORE_ASSETS);
      list.forEach(function (asset) {
        if (!asset || !asset.id || !asset.blob) return;
        store.put(asset);
        count += 1;
      });
    } catch (err) {
      resolve(0);
      return;
    }
    tx.oncomplete = function () { resolve(count); };
    tx.onerror = function () { resolve(0); };
  });
}

/**
 * 列出资源 id
 * @returns {Promise<string[]>} id 列表
 */
async function idbListAssets() {
  const db = await openDb();
  if (!db) return [];
  return new Promise(function (resolve) {
    let ids = [];
    let tx = null;
    try {
      tx = db.transaction(STORE_ASSETS, 'readonly');
      const request = tx.objectStore(STORE_ASSETS).getAllKeys();
      request.onsuccess = function () { ids = request.result || []; };
    } catch (err) {
      resolve([]);
      return;
    }
    tx.oncomplete = function () { resolve(ids); };
    tx.onerror = function () { resolve([]); };
  });
}

/**
 * 清空全部数据（测试与「清空存档」使用）
 * @returns {Promise<boolean>} 是否成功
 */
async function idbClearAll() {
  const db = await openDb();
  if (!db) return false;
  return new Promise(function (resolve) {
    let tx = null;
    try {
      tx = db.transaction([STORE_DOCS, STORE_ASSETS], 'readwrite');
      tx.objectStore(STORE_DOCS).clear();
      tx.objectStore(STORE_ASSETS).clear();
    } catch (err) {
      resolve(false);
      return;
    }
    tx.oncomplete = function () { resolve(true); };
    tx.onerror = function () { resolve(false); };
  });
}

export {
  DB_NAME, DB_VERSION, idbInit, idbReady, idbGetDoc, idbPutDoc,
  idbGetAsset, idbPutAssets, idbListAssets, idbClearAll
};
