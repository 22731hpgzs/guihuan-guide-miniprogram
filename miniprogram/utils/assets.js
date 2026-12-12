/** Subpackage coordination, asset URL resolution, and Canvas 2D LRU image loading. */
const config = require('../config');

const loadedPackages = new Set();
const pendingPackages = new Map();

function isCdnMode() {
  return config.assetMode === 'cdn' && Boolean(config.assetBaseUrl);
}

function trimmedBaseUrl() {
  return String(config.assetBaseUrl || '').replace(/\/+$/, '');
}

function isSubpackageReady(name) {
  if (!name) return true;
  if (name !== 'pkg-data' && isCdnMode()) return true;
  return loadedPackages.has(name);
}

function ensureSubpackage(name) {
  if (!name || isSubpackageReady(name)) return Promise.resolve();
  if (pendingPackages.has(name)) return pendingPackages.get(name);
  if (typeof wx === 'undefined' || typeof wx.loadSubpackage !== 'function') {
    loadedPackages.add(name);
    return Promise.resolve();
  }
  const taskPromise = new Promise((resolve, reject) => {
    wx.loadSubpackage({
      name,
      success() {
        loadedPackages.add(name);
        pendingPackages.delete(name);
        resolve();
      },
      fail(err) {
        pendingPackages.delete(name);
        reject(err);
      },
    });
  });
  pendingPackages.set(name, taskPromise);
  return taskPromise;
}

function subpackageForPath(relPath) {
  if (!relPath) return null;
  const match = /^\/?(pkg-[^/]+)\//.exec(relPath);
  return match ? match[1] : null;
}

function resolveAssetUrl(relPath) {
  if (!relPath) return '';
  if (/^https?:\/\//i.test(relPath) || /^data:/i.test(relPath)) return relPath;
  const normalized = String(relPath).replace(/^\/+/, '');
  if (isCdnMode()) {
    const stripped = normalized.replace(/^(?:assets|pkg-[^/]+)\//, '');
    return `${trimmedBaseUrl()}/${stripped}`;
  }
  return `/${normalized}`;
}

function resolveTile(mapMeta, z, tx, ty) {
  const mainMax = mapMeta.mainMaxZoom != null ? mapMeta.mainMaxZoom : 2;
  const file = `tiles/${mapMeta.key}/${z}/${tx}_${ty}.webp`;
  if (z <= mainMax || isCdnMode()) {
    return {
      pkg: null,
      key: `${mapMeta.key}/${z}/${tx}_${ty}`,
      url: resolveAssetUrl(`assets/${file}`),
    };
  }
  const pkg = `pkg-${mapMeta.key}`;
  return {
    pkg,
    key: `${mapMeta.key}/${z}/${tx}_${ty}`,
    url: resolveAssetUrl(`${pkg}/${file}`),
  };
}

const RETRY_COOLDOWN_MS = 4000;

class CanvasImageCache {
  constructor(canvas, onReady, maxTiles) {
    this.canvas = canvas;
    this.onReady = onReady;
    this.maxTiles = maxTiles || 160;
    this.tiles = new Map();
    this.pinned = new Map();
    this.disposed = false;
  }

  getTile(info) {
    if (this.disposed) return null;
    if (info.pkg && !isSubpackageReady(info.pkg)) {
      ensureSubpackage(info.pkg).then(() => {
        if (!this.disposed && this.onReady) this.onReady();
      }).catch(() => {});
      return null;
    }
    return this._fetch(this.tiles, info.key, info.url, true);
  }

  getIcon(relPath) {
    if (this.disposed || !relPath) return null;
    const pkg = subpackageForPath(relPath);
    if (pkg && !isSubpackageReady(pkg)) {
      ensureSubpackage(pkg).then(() => {
        if (!this.disposed && this.onReady) this.onReady();
      }).catch(() => {});
      return null;
    }
    const url = resolveAssetUrl(relPath);
    return this._fetch(this.pinned, url, url, false);
  }

  peekTile(key) {
    const entry = this.tiles.get(key);
    return entry && entry.status === 'ready' ? entry.img : null;
  }

  _fetch(store, key, url, evictable) {
    const existing = store.get(key);
    if (existing) {
      if (evictable) {
        store.delete(key);
        store.set(key, existing);
      }
      if (existing.status === 'ready') return existing.img;
      if (existing.status === 'loading') return null;
      if (Date.now() - existing.failedAt < RETRY_COOLDOWN_MS) return null;
    }

    const entry = { status: 'loading', img: null, failedAt: 0 };
    store.set(key, entry);
    this._loadWithFallback(entry, url, evictable);
    return null;
  }

  _loadWithFallback(entry, url, evictable) {
    const bindImage = (src, allowFallback) => {
      if (this.disposed || !this.canvas) return;
      const img = this.canvas.createImage();
      img.onload = () => {
        if (this.disposed) return;
        entry.status = 'ready';
        entry.img = img;
        if (evictable) this._trimTiles();
        if (this.onReady) this.onReady();
      };
      img.onerror = () => {
        if (this.disposed) return;
        if (allowFallback && typeof wx !== 'undefined' && typeof wx.getImageInfo === 'function') {
          wx.getImageInfo({
            src: url,
            success: (info) => {
              if (info && info.path && info.path !== src) {
                bindImage(info.path, false);
              } else {
                entry.status = 'error';
                entry.failedAt = Date.now();
              }
            },
            fail: () => {
              entry.status = 'error';
              entry.failedAt = Date.now();
            },
          });
          return;
        }
        entry.status = 'error';
        entry.failedAt = Date.now();
      };
      img.src = src;
    };
    bindImage(url, true);
  }

  _trimTiles() {
    let attempts = 0;
    while (this.tiles.size > this.maxTiles && attempts < this.tiles.size) {
      attempts += 1;
      const oldestKey = this.tiles.keys().next().value;
      const item = this.tiles.get(oldestKey);
      // Keep root zoom-0 overview tiles cached permanently as fallback backdrops.
      if (oldestKey && oldestKey.indexOf('/0/0_0') >= 0 && this.tiles.size > 2) {
        this.tiles.delete(oldestKey);
        this.tiles.set(oldestKey, item);
        continue;
      }
      this.tiles.delete(oldestKey);
    }
  }

  dispose() {
    this.disposed = true;
    this.tiles.clear();
    this.pinned.clear();
    this.canvas = null;
  }
}

module.exports = {
  isCdnMode,
  isSubpackageReady,
  ensureSubpackage,
  subpackageForPath,
  resolveAssetUrl,
  resolveTile,
  CanvasImageCache,
};
