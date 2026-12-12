/** Main interactive map page wiring Canvas 2D rendering, gestures, layers, search, and drawers. */
const config = require('../../config');
const store = require('../../utils/store');
const text = require('../../utils/text');
const assets = require('../../utils/assets');
const { GLYPHS, UI } = require('../../utils/svg-icons');
const { MapEngine, STACK_GAP_PX } = require('../../utils/map-engine');
const util = require('../../utils/util.js');
const MAP_GATE = require('../../utils/map-gate.js');

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (err) {
    return '';
  }
}

function getViewportMetrics() {
  let win = null;
  if (typeof wx.getWindowInfo === 'function') {
    win = wx.getWindowInfo();
  } else {
    win = wx.getSystemInfoSync();
  }
  const width = win.windowWidth || 375;
  const height = win.windowHeight || 667;
  const dpr = Math.min(3, win.pixelRatio || 2);
  const safeBottom = win.safeArea ? Math.max(0, height - win.safeArea.bottom) : 0;
  let menuTop = (win.statusBarHeight || 24) + 6;
  let menuHeight = 32;
  let menuRightGap = 104;
  if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
    const rect = wx.getMenuButtonBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      menuTop = rect.top;
      menuHeight = rect.height;
      menuRightGap = Math.max(96, width - rect.left + 10);
    }
  }
  return {
    width,
    height,
    dpr,
    safeBottom,
    menuTop,
    menuHeight,
    menuBottom: menuTop + menuHeight,
    menuRightGap,
  };
}

function makeChip(cat, p) {
  const raw = (p && p.ic) || (cat && cat.icon) || '';
  if (!raw || (cat && cat.style === 'svg')) {
    return { kind: 'svg', src: GLYPHS[(cat && cat.glyph) || 'monster'] || GLYPHS.monster };
  }
  if (cat.style === 'frame') {
    return {
      kind: p && p.head ? 'frame' : 'badge',
      src: assets.resolveAssetUrl(raw),
      head: p && p.head ? assets.resolveAssetUrl(p.head) : '',
    };
  }
  return { kind: cat.style || 'badge', src: assets.resolveAssetUrl(raw) };
}

Page({
  data: {
    ui: UI,
    loading: true,
    loadError: '',
    mapBg: '#181f1c',
    menuTop: 48,
    menuHeight: 32,
    menuRightGap: 104,
    hudTop: 94,
    safeBottom: 0,
    mapKey: '',
    mapTabs: [],
    centerLabel: '',
    enabledCount: 0,
    sheet: 'none', // 'none' | 'layers' | 'stack' | 'list' | 'point'
    sheetTall: false,
    query: '',
    groups: [],
    results: [],
    resultsTotal: 0,
    resultsCapped: false,
    foundHere: 0,
    foundTotal: 0,
    hideFound: false,
    stackView: null,
    listView: null,
    pointView: null,
    searchFocus: false,
  },

  onLoad(options) {
    // 站内「互动地图开关」页内兜底：正常入口已被闸口拦住，这里覆盖分享/扫码直达。
    // 复用 util.callCloud + map-gate 的 fail-open 归一化，异常一律放行、绝不误拦。
    MAP_GATE.guardMapEntry({ callCloud: util.callCloud }).then((allowed) => {
      if (!allowed && typeof wx !== 'undefined' && typeof wx.navigateBack === 'function') {
        wx.navigateBack();
      }
    });
    this._launchMap = options && options.map ? safeDecode(options.map) : '';
    this._launchId = options && options.id ? safeDecode(options.id) : '';
    const metrics = getViewportMetrics();
    this._metrics = metrics;
    this.engine = new MapEngine();
    this.engine.setViewport(metrics.width, metrics.height);
    this._canvas = null;
    this._ctx = null;
    this._cache = null;
    this._rafId = 0;
    this._dirty = false;
    this._visible = true;
    this._searchTimer = 0;
    this._coordTimer = 0;
    this._gesture = null;
    this._lastTap = null;
    this._sheetTouchY = 0;
    this._lastStackIds = null;
    this._headReady = assets.isSubpackageReady('pkg-heads');
    this._state = null;

    this.setData({
      menuTop: metrics.menuTop,
      menuHeight: metrics.menuHeight,
      menuRightGap: metrics.menuRightGap,
      hudTop: metrics.menuBottom + 14,
      safeBottom: metrics.safeBottom,
    });
  },

  onReady() {
    this._boot();
  },

  onShow() {
    this._visible = true;
    this._requestRender();
  },

  onHide() {
    this._visible = false;
    this._cancelRaf();
  },

  onUnload() {
    this._visible = false;
    this._cancelRaf();
    clearTimeout(this._searchTimer);
    clearTimeout(this._coordTimer);
    if (this._cache) {
      this._cache.dispose();
      this._cache = null;
    }
    this._canvas = null;
    this._ctx = null;
  },

  onShareAppMessage() {
    const st = this._state;
    if (!st) return { title: '归环 · 互动地图', path: '/pages/map/index' };
    if (st.selectedId) {
      const p = st.byId.get(st.selectedId);
      if (p) {
        return {
          title: `${p.t} · 归环互动地图`,
          path: `/pages/map/index?map=${encodeURIComponent(p.m)}&id=${encodeURIComponent(p.id)}`,
        };
      }
    }
    const m = st.mapsByKey.get(st.mapKey);
    return {
      title: `${m ? m.name + ' · ' : ''}归环互动地图`,
      path: `/pages/map/index?map=${encodeURIComponent(st.mapKey)}`,
    };
  },

  onShareTimeline() {
    const st = this._state;
    const p = st && st.selectedId ? st.byId.get(st.selectedId) : null;
    return {
      title: p ? `${p.t} · 归环互动地图` : '归环 · 互动地图',
      query: p ? `map=${encodeURIComponent(p.m)}&id=${encodeURIComponent(p.id)}` : `map=${encodeURIComponent(st ? st.mapKey : 'laurelia')}`,
    };
  },

  async _boot() {
    this.setData({ loading: true, loadError: '' });
    try {
      const [canvasReady, dataset] = await Promise.all([this._initCanvas(), this._loadData()]);
      if (!canvasReady) throw new Error('未能初始化地图画布，请升级微信版本后重试。');
      this._hydrateState(dataset);
      const st = this._state;
      const launchPoint = this._launchId ? st.byId.get(this._launchId) : null;
      const startMap =
        (this._launchMap && st.mapsByKey.has(this._launchMap) && this._launchMap) ||
        (launchPoint && launchPoint.m) ||
        dataset.core.maps[0].key;
      this.setData({
        loading: false,
      });
      this._switchMap(startMap, !launchPoint);
      if (launchPoint) {
        this._selectPoint(launchPoint.id, true);
      }
    } catch (err) {
      this.setData({
        loading: false,
        loadError: (err && err.message) || '地图资源加载失败，请检查网络或重试。',
      });
    }
  },

  onRetryBoot() {
    this._boot();
  },

  _initCanvas() {
    return new Promise((resolve) => {
      const query = wx.createSelectorQuery().in(this);
      query
        .select('#mapCanvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          const hit = res && res[0];
          if (!hit || !hit.node) {
            resolve(false);
            return;
          }
          const canvas = hit.node;
          const ctx = canvas.getContext('2d');
          const dpr = this._metrics.dpr;
          canvas.width = Math.max(1, Math.round(hit.width * dpr));
          canvas.height = Math.max(1, Math.round(hit.height * dpr));
          ctx.scale(dpr, dpr);
          this._canvas = canvas;
          this._ctx = ctx;
          this._metrics.width = hit.width;
          this._metrics.height = hit.height;
          this.engine.setViewport(hit.width, hit.height);
          if (this._cache) this._cache.dispose();
          this._cache = new assets.CanvasImageCache(canvas, () => this._requestRender(), 160);
          resolve(true);
        });
    });
  },

  async _loadData() {
    await assets.ensureSubpackage('pkg-data');
    // Keep literal string specifiers so WeChat DevTools tracks cross-subpackage async requires.
    const [core, points, texts] = await Promise.all([
      require.async('../../pkg-data/data/core.js'),
      require.async('../../pkg-data/data/points.js'),
      require.async('../../pkg-data/data/texts.js'),
    ]);
    return { core, points, texts };
  },

  _hydrateState({ core, points, texts }) {
    const mapsByKey = new Map(core.maps.map((m) => [m.key, m]));
    const catsByKey = new Map(core.categories.map((c) => [c.key, c]));
    const catOrder = new Map(core.categories.map((c, i) => [c.key, i]));
    const groupOrder = new Map(core.groups.map((g, i) => [g.key, i]));
    const byId = new Map(points.map((p) => [p.id, p]));
    const regionOrder = new Map();
    core.maps.forEach((m) => m.regions.forEach((r, i) => regionOrder.set(r.id, i)));

    const pointsBy = new Map();
    const mapCounts = new Map();
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      const key = `${p.m}|${p.c}`;
      let list = pointsBy.get(key);
      if (!list) {
        list = [];
        pointsBy.set(key, list);
      }
      list.push(p);
      mapCounts.set(p.m, (mapCounts.get(p.m) || 0) + 1);
    }
    pointsBy.forEach((list) => list.sort((a, b) => text.byReadingOrder(a, b, regionOrder)));

    const defaultOn = core.categories.filter((c) => c.on).map((c) => c.key);
    const savedEnabled = store.get('enabled', defaultOn);
    const enabled = new Set(Array.isArray(savedEnabled) ? savedEnabled.filter((k) => catsByKey.has(k)) : defaultOn);
    const savedFound = store.get('found', []);
    const found = new Set(Array.isArray(savedFound) ? savedFound : []);
    const savedCollapsed = store.get('collapsed', config.defaultCollapsedGroups);
    const collapsed = new Set(Array.isArray(savedCollapsed) ? savedCollapsed : config.defaultCollapsedGroups);
    const hideFound = Boolean(store.get('hideFound', false));

    this._state = {
      core,
      points,
      texts,
      mapsByKey,
      catsByKey,
      catOrder,
      groupOrder,
      byId,
      regionOrder,
      pointsBy,
      mapCounts,
      paths: core.paths,
      circles: core.circles,
      landplots: core.landplots,
      hubs: core.hubs,
      defaultOn,
      mapKey: '',
      enabled,
      found,
      collapsed,
      hideFound,
      selectedId: null,
      listCat: '',
      query: '',
      searchIndex: null,
    };
  },

  _persist(key) {
    const st = this._state;
    if (!st) return;
    if (key === 'enabled') store.set('enabled', Array.from(st.enabled));
    else if (key === 'found') store.set('found', Array.from(st.found));
    else if (key === 'collapsed') store.set('collapsed', Array.from(st.collapsed));
    else if (key === 'hideFound') store.set('hideFound', st.hideFound);
  },

  _viewPadding(sheetOverride, tallOverride) {
    const m = this._metrics;
    const sheet = sheetOverride !== undefined ? sheetOverride : this.data.sheet;
    const tall = tallOverride !== undefined ? tallOverride : this.data.sheetTall;
    let bottom = 86 + m.safeBottom;
    if (sheet === 'layers' || sheet === 'list') bottom = Math.round(m.height * 0.66);
    else if (sheet === 'stack') bottom = Math.round(m.height * 0.5);
    else if (sheet === 'point') bottom = Math.round(m.height * (tall ? 0.78 : 0.5));
    return {
      top: m.menuBottom + 16,
      right: 64,
      bottom: Math.min(bottom, Math.round(m.height * 0.78)),
      left: 16,
    };
  },

  _switchMap(key, fit) {
    const st = this._state;
    const meta = st.mapsByKey.get(key) || st.core.maps[0];
    if (st.mapKey === meta.key) return;
    st.mapKey = meta.key;
    // Network asset modes never read tiles from subpackages, so don't download them.
    if (!assets.isNetworkMode()) {
      assets.ensureSubpackage(`pkg-${meta.key}`).then(() => this._requestRender()).catch(() => {});
    }
    this.engine.setMap(meta, this._viewPadding('none', false));
    if (!fit) this.engine.stopMotion();
    const mapTabs = st.core.maps.map((item) => ({
      key: item.key,
      name: item.name,
      en: (item.en || '').toUpperCase(),
      count: text.fmtInt(st.mapCounts.get(item.key) || 0),
      active: item.key === meta.key,
    }));
    this.setData({
      mapKey: meta.key,
      mapBg: meta.background || '#181f1c',
      mapTabs,
      enabledCount: this._enabledCountOnMap(),
    });
    this._syncPanelData();
    this._updateCenterLabel(true);
    this._requestRender();
  },

  _enabledCountOnMap() {
    const st = this._state;
    let n = 0;
    st.enabled.forEach((k) => {
      if (st.pointsBy.has(`${st.mapKey}|${k}`)) n += 1;
    });
    return n;
  },

  _ensureHeadSubpackage() {
    if (this._headReady) return;
    assets.ensureSubpackage('pkg-heads').then(() => {
      this._headReady = true;
      if (this.data.sheet === 'point' && this._state && this._state.selectedId) {
        this._syncPointView(this._state.selectedId, true);
      }
    }).catch(() => {});
  },

  // -------------------------------------------------------------- render loop
  _requestRender() {
    this._dirty = true;
    if (!this._visible || this._rafId || !this._canvas) return;
    this._rafId = this._canvas.requestAnimationFrame(() => this._tick());
  },

  _cancelRaf() {
    if (this._rafId && this._canvas && typeof this._canvas.cancelAnimationFrame === 'function') {
      this._canvas.cancelAnimationFrame(this._rafId);
    }
    this._rafId = 0;
  },

  _tick() {
    this._rafId = 0;
    if (!this._visible || !this._ctx || !this._state || !this._state.mapKey) return;
    const now = Date.now();
    const moving = this.engine.step(now);
    const pulsing = Boolean(this._state.selectedId);
    if (this._dirty || moving || pulsing) {
      this._dirty = false;
      this.engine.draw(this._ctx, now, this._state, this._cache);
      // 收起态控件画进 Canvas（规避原生组件置顶）；展开态改用 WXML 的
      // top-bar / zoom-dock，且必须清空热区，避免与面板点击互相误触发。
      if (this.data.sheet === 'none') this._drawOverlayControls(this._ctx);
      else this._controlHitAreas = [];
    }
    if (moving) this._updateCenterLabel(false);
    else this._updateCenterLabel(true);
    if (moving || pulsing || this._dirty) {
      this._rafId = this._canvas.requestAnimationFrame(() => this._tick());
    }
  },

  _updateCenterLabel(immediate) {
    const write = () => {
      this._coordTimer = 0;
      const info = this.engine.centerWorld();
      const label = info
        ? `${info.region ? info.region + ' · ' : ''}X ${text.fmt(info.wx)} · Z ${text.fmt(info.wz)}`
        : '';
      if (label !== this.data.centerLabel) {
        this.setData({ centerLabel: label });
      }
    };
    if (immediate) {
      clearTimeout(this._coordTimer);
      write();
    } else if (!this._coordTimer) {
      this._coordTimer = setTimeout(write, 90);
    }
  },

  // ------------------------------------ canvas-drawn UI (native-layer fallback)
  _roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
  },

  _drawOverlayControls(ctx) {
    const m = this._metrics;
    const w = m.width;
    const h = m.height;
    const hits = [];
    const glass = 'rgba(13, 19, 17, 0.92)';
    const line = 'rgba(222, 232, 224, 0.18)';
    const teal = '#80e1da';
    const ink = '#ece7d7';

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;

    const backR = 17;
    const backX = 12 + backR;
    const backY = m.menuTop + m.menuHeight / 2;
    ctx.fillStyle = glass;
    ctx.strokeStyle = line;
    ctx.beginPath();
    ctx.arc(backX, backY, backR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = '500 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('‹', backX - 1, backY - 1);
    hits.push({ type: 'back', cx: backX, cy: backY, r: backR + 6 });

    const tabs = this.data.mapTabs || [];
    const tabRight = w - m.menuRightGap - 6;
    let tx = backX + backR + 10;
    for (let i = 0; i < tabs.length && tx + 66 < tabRight; i += 1) {
      const t = tabs[i];
      const tw = 62;
      const th = m.menuHeight;
      const ty = m.menuTop;
      ctx.fillStyle = t.active ? 'rgba(128, 225, 218, 0.20)' : glass;
      ctx.strokeStyle = t.active ? 'rgba(128, 225, 218, 0.55)' : line;
      this._roundRect(ctx, tx, ty, tw, th, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = t.active ? teal : ink;
      ctx.font = '500 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t.name, tx + tw / 2, ty + th / 2 - 1);
      hits.push({ type: 'map', key: t.key, x: tx, y: ty, w: tw, h: th });
      tx += tw + 6;
    }

    const zx = w - 12 - 17;
    let zy = m.menuBottom + 14 + 17;
    const zLabels = ['+', '−', '⟲'];
    const zTypes = ['zoomIn', 'zoomOut', 'zoomFit'];
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = glass;
      ctx.strokeStyle = line;
      ctx.beginPath();
      ctx.arc(zx, zy, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = zLabels[i] === '⟲' ? teal : ink;
      ctx.font = '500 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(zLabels[i], zx, zy - 1);
      hits.push({ type: zTypes[i], cx: zx, cy: zy, r: 21 });
      zy += 42;
    }

    const dockH = 46;
    const dockW = Math.min(196, w - 24);
    const dx = 12;
    const dy = h - m.safeBottom - 12 - dockH;
    ctx.fillStyle = 'rgba(128, 225, 218, 0.16)';
    ctx.strokeStyle = 'rgba(128, 225, 218, 0.55)';
    this._roundRect(ctx, dx, dy, dockW, dockH, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = '500 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('☰ 资源列表', dx + 16, dy + dockH / 2);
    ctx.fillStyle = teal;
    ctx.font = '500 13px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(this.data.enabledCount || 0), dx + dockW - 16, dy + dockH / 2);
    hits.push({ type: 'layers', x: dx, y: dy, w: dockW, h: dockH });

    ctx.fillStyle = 'rgba(236, 231, 215, 0.55)';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('归环 · 互动地图 · v0.5.0', w / 2, dy - 14);

    ctx.restore();
    this._controlHitAreas = hits;
  },

  _hitControl(x, y) {
    const list = this._controlHitAreas || [];
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      if (a.r !== undefined) {
        if (Math.hypot(x - a.cx, y - a.cy) <= a.r) return a;
      } else if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) {
        return a;
      }
    }
    return null;
  },

  _runControl(a) {
    if (!a) return;
    if (a.type === 'back') {
      if (getCurrentPages().length > 1) wx.navigateBack();
      else wx.switchTab({ url: '/pages/index/index' });
    } else if (a.type === 'map') {
      this._switchMap(a.key, true);
    } else if (a.type === 'layers') {
      this.onOpenLayers();
    } else if (a.type === 'zoomIn') {
      this.onZoomIn();
    } else if (a.type === 'zoomOut') {
      this.onZoomOut();
    } else if (a.type === 'zoomFit') {
      this.onZoomFit();
    }
  },

  _resumeCanvas() {
    this._cancelRaf();
    if (!this._canvas || !this._ctx) {
      this._initCanvas().then((ok) => { if (ok) this._requestRender(); });
      return;
    }
    this._dirty = true;
    this._requestRender();
  },

  // ----------------------------------------------------------- touch gestures
  onCanvasTouchStart(e) {
    if (!this._state || !this._state.mapKey) return;
    const touches = e.touches || [];
    this.engine.stopMotion();
    if (touches.length === 1) {
      const t = touches[0];
      const now = Date.now();
      this._gesture = {
        mode: 'pan',
        startX: t.x,
        startY: t.y,
        lastX: t.x,
        lastY: t.y,
        lastAt: now,
        vx: 0,
        vy: 0,
        moved: false,
      };
    } else if (touches.length >= 2) {
      const a = touches[0];
      const b = touches[1];
      this._gesture = {
        mode: 'pinch',
        dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        startZoom: this.engine.zoom,
        moved: true,
      };
    }
  },

  onCanvasTouchMove(e) {
    const g = this._gesture;
    const touches = e.touches || [];
    if (!g || !this._state) return;

    if (touches.length >= 2) {
      const a = touches[0];
      const b = touches[1];
      const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      if (g.mode !== 'pinch') {
        this._gesture = { mode: 'pinch', dist, midX, midY, startZoom: this.engine.zoom, moved: true };
        return;
      }
      this.engine.panBy(midX - g.midX, midY - g.midY);
      const nextZoom = g.startZoom + Math.log2(dist / g.dist);
      this.engine.zoomAt(midX, midY, nextZoom);
      g.midX = midX;
      g.midY = midY;
      this._updateCenterLabel(false);
      this._requestRender();
      return;
    }

    if (touches.length === 1 && g.mode === 'pan') {
      const t = touches[0];
      const now = Date.now();
      const dx = t.x - g.lastX;
      const dy = t.y - g.lastY;
      if (!g.moved && Math.hypot(t.x - g.startX, t.y - g.startY) > 6) {
        g.moved = true;
      }
      if (g.moved) {
        const dt = Math.max(1, now - g.lastAt);
        g.vx = g.vx * 0.45 + (dx / dt) * 0.55;
        g.vy = g.vy * 0.45 + (dy / dt) * 0.55;
        this.engine.panBy(dx, dy);
        this._updateCenterLabel(false);
        this._requestRender();
      }
      g.lastX = t.x;
      g.lastY = t.y;
      g.lastAt = now;
    }
  },

  onCanvasTouchEnd(e) {
    const g = this._gesture;
    const remaining = e.touches || [];
    if (remaining.length === 1) {
      const t = remaining[0];
      this._gesture = {
        mode: 'pan',
        startX: t.x,
        startY: t.y,
        lastX: t.x,
        lastY: t.y,
        lastAt: Date.now(),
        vx: 0,
        vy: 0,
        moved: true,
      };
      return;
    }
    this._gesture = null;
    if (!g) return;

    if (g.mode === 'pan' && !g.moved) {
      const now = Date.now();
      const ctrl = this.data.sheet === 'none' ? this._hitControl(g.startX, g.startY) : null;
      if (ctrl) {
        this._lastTap = null;
        this._runControl(ctrl);
        return;
      }
      const prev = this._lastTap;
      const hit = this.engine.hitTest(g.startX, g.startY);
      if (hit) {
        this._lastTap = null;
        this._handleStackTap(hit);
        return;
      }
      if (prev && now - prev.at < 280 && Math.hypot(g.startX - prev.x, g.startY - prev.y) < 32) {
        this._lastTap = null;
        const target = this.engine.screenToMap(g.startX, g.startY);
        const pad = { top: 0, right: 0, bottom: 0, left: 0 };
        this.engine.flyTo(target.x, target.y, Math.min(this.engine.maxZoom, this.engine.zoom + 1.25), pad, 260);
        this._requestRender();
        return;
      }
      this._lastTap = { x: g.startX, y: g.startY, at: now };
      if (this.data.sheet !== 'none') {
        this._closeSheet();
      }
      return;
    }

    if (g.mode === 'pan' && g.moved && Date.now() - g.lastAt < 80) {
      if (this.engine.startInertia(g.vx, g.vy)) {
        this._requestRender();
        return;
      }
    }
    this._updateCenterLabel(true);
  },

  _handleStackTap(leader) {
    const group = leader.group;
    if (group.length < 2) {
      this._lastStackIds = null;
      this._selectPoint(leader.p.id, false);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < group.length; i += 1) {
      const pt = group[i];
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const span = Math.hypot(maxX - minX, maxY - minY);
    if (span > 6 && this.engine.zoom < 5.5) {
      const m = this._state.mapsByKey.get(this._state.mapKey);
      const maxSide = leader.maxSide || leader.side || 30;
      const needed = m.maxNativeZoom + Math.log2(((maxSide + STACK_GAP_PX) * 1.4) / span);
      const nextZ = Math.min(this.engine.maxZoom, Math.max(this.engine.zoom + 1.25, needed));
      this.engine.flyTo((minX + maxX) / 2, (minY + maxY) / 2, nextZ, this._viewPadding('none', false), 320);
      this._requestRender();
      return;
    }
    this._openStack(group.map((pt) => pt.id));
  },

  // --------------------------------------------------------------- HUD events
  onSwitchMap(e) {
    const key = e.currentTarget.dataset.map;
    if (!key || !this._state || key === this._state.mapKey) return;
    this._state.selectedId = null;
    this._lastStackIds = null;
    this.setData({ sheet: 'none', sheetTall: false, pointView: null, stackView: null, listView: null });
    this._switchMap(key, true);
    this._resumeCanvas();
  },

  onZoomIn() {
    if (!this.engine || !this.engine.map) return;
    const pad = this._viewPadding();
    const cx = this.engine.screenToMap(this._metrics.width / 2, (pad.top + (this._metrics.height - pad.bottom)) / 2);
    this.engine.flyTo(cx.x, cx.y, this.engine.zoom + 0.85, pad, 220);
    this._requestRender();
  },

  onZoomOut() {
    if (!this.engine || !this.engine.map) return;
    const pad = this._viewPadding();
    const cx = this.engine.screenToMap(this._metrics.width / 2, (pad.top + (this._metrics.height - pad.bottom)) / 2);
    this.engine.flyTo(cx.x, cx.y, this.engine.zoom - 0.85, pad, 220);
    this._requestRender();
  },

  onZoomFit() {
    if (!this.engine || !this.engine.map) return;
    this.engine.fitWorld(this._viewPadding(), true);
    this._requestRender();
  },

  onOpenLayers(e) {
    if (!this._state) return;
    const focus = Boolean(e && e.currentTarget && e.currentTarget.dataset.focus);
    this._syncPanelData();
    this.setData({
      sheet: 'layers',
      sheetTall: false,
      searchFocus: focus,
    });
  },

  onCloseSheet() {
    this._closeSheet();
  },

  _closeSheet() {
    const st = this._state;
    if (st) st.selectedId = null;
    this._lastStackIds = null;
    this.setData({
      sheet: 'none',
      sheetTall: false,
      searchFocus: false,
      pointView: null,
      stackView: null,
      listView: null,
    });
    this._resumeCanvas();
  },

  onToggleSheetTall() {
    if (this.data.sheet !== 'point') {
      this._closeSheet();
      return;
    }
    this.setData({ sheetTall: !this.data.sheetTall });
  },

  onSheetHandleTouchStart(e) {
    const t = e.touches && e.touches[0];
    this._sheetTouchY = t ? t.clientY : 0;
  },

  onSheetHandleTouchEnd(e) {
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - this._sheetTouchY;
    if (dy > 44) {
      if (this.data.sheet === 'point' && this.data.sheetTall) {
        this.setData({ sheetTall: false });
      } else {
        this._closeSheet();
      }
    } else if (dy < -44 && this.data.sheet === 'point' && !this.data.sheetTall) {
      this.setData({ sheetTall: true });
    }
  },

  // ----------------------------------------------------------- layers/search
  _syncPanelData() {
    const st = this._state;
    if (!st || !st.mapKey) return;
    const catsOnMap = st.core.categories.filter((c) => st.pointsBy.has(`${st.mapKey}|${c.key}`));
    let foundHere = 0;
    for (let i = 0; i < st.points.length; i += 1) {
      const p = st.points[i];
      if (p.m === st.mapKey && st.found.has(p.id)) foundHere += 1;
    }

    if (st.query) {
      if (!st.searchIndex) {
        st.searchIndex = text.buildSearchIndex(st.points, st.texts, st.catsByKey, st.landplots, st.hubs);
      }
      const foundRes = text.searchPoints(st.searchIndex, st.query, {
        mapKey: st.mapKey,
        catsByKey: st.catsByKey,
        groupOrder: st.groupOrder,
        regionOrder: st.regionOrder,
        limit: 100,
      });
      const results = foundRes.items.map((h) => {
        const cat = st.catsByKey.get(h.p.c);
        const rName = text.regionName(st.landplots, h.p);
        const mName = h.here ? '' : st.mapsByKey.get(h.p.m).name;
        return {
          id: h.p.id,
          title: h.p.t,
          meta: text.joinMeta([cat.name, rName, mName], h.p.t),
          snip: h.snip,
          chip: makeChip(cat, h.p),
          found: st.found.has(h.p.id),
        };
      });
      this.setData({
        results,
        resultsTotal: foundRes.total,
        resultsCapped: foundRes.total > results.length,
        foundHere,
        foundTotal: st.found.size,
        hideFound: st.hideFound,
        enabledCount: this._enabledCountOnMap(),
      });
      return;
    }

    const groups = [];
    for (let i = 0; i < st.core.groups.length; i += 1) {
      const g = st.core.groups[i];
      const members = catsOnMap.filter((c) => c.group === g.key);
      if (!members.length) continue;
      let onCount = 0;
      const collapsed = st.collapsed.has(g.key);
      const items = collapsed
        ? []
        : members.map((c) => {
            const list = st.pointsBy.get(`${st.mapKey}|${c.key}`) || [];
            let f = 0;
            for (let j = 0; j < list.length; j += 1) {
              if (st.found.has(list[j].id)) f += 1;
            }
            const on = st.enabled.has(c.key);
            if (on) onCount += 1;
            return {
              key: c.key,
              name: c.name,
              on,
              found: f,
              total: list.length,
              chip: makeChip(c, null),
            };
          });
      if (collapsed) {
        for (let j = 0; j < members.length; j += 1) {
          if (st.enabled.has(members[j].key)) onCount += 1;
        }
      }
      groups.push({
        key: g.key,
        name: g.name,
        en: (g.en || '').toUpperCase(),
        grid: Boolean(g.grid),
        collapsed,
        onCount,
        totalCount: members.length,
        allOn: onCount === members.length,
        items,
      });
    }
    this.setData({
      groups,
      results: [],
      resultsTotal: 0,
      resultsCapped: false,
      foundHere,
      foundTotal: st.found.size,
      hideFound: st.hideFound,
      enabledCount: this._enabledCountOnMap(),
    });
  },

  onSearchInput(e) {
    const value = e.detail.value || '';
    this.setData({ query: value });
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => {
      if (!this._state) return;
      this._state.query = value.trim();
      this._syncPanelData();
    }, 120);
  },

  onClearSearch() {
    clearTimeout(this._searchTimer);
    if (!this._state) return;
    this._state.query = '';
    this.setData({ query: '' });
    this._syncPanelData();
  },

  onSearchConfirm() {
    if (this.data.results.length > 0) {
      this._lastStackIds = null;
      this._selectPoint(this.data.results[0].id, true);
    }
  },

  onToggleGroup(e) {
    const gKey = e.currentTarget.dataset.group;
    const st = this._state;
    if (!st || !gKey) return;
    if (st.collapsed.has(gKey)) {
      st.collapsed.delete(gKey);
      if (gKey === 'people') this._ensureHeadSubpackage();
    } else {
      st.collapsed.add(gKey);
    }
    this._persist('collapsed');
    this._syncPanelData();
  },

  onBulkGroup(e) {
    const gKey = e.currentTarget.dataset.group;
    const enable = e.currentTarget.dataset.on === '1';
    const st = this._state;
    if (!st || !gKey) return;
    st.core.categories.forEach((c) => {
      if (c.group === gKey && st.pointsBy.has(`${st.mapKey}|${c.key}`)) {
        if (enable) st.enabled.add(c.key);
        else st.enabled.delete(c.key);
      }
    });
    if (enable && gKey === 'people') this._ensureHeadSubpackage();
    this._persist('enabled');
    this._syncPanelData();
    this._requestRender();
  },

  onToggleCat(e) {
    const key = e.currentTarget.dataset.cat;
    const st = this._state;
    if (!st || !key) return;
    if (st.enabled.has(key)) st.enabled.delete(key);
    else {
      st.enabled.add(key);
      if (key === 'npc') this._ensureHeadSubpackage();
    }
    this._persist('enabled');
    this._syncPanelData();
    this._requestRender();
  },

  onOpenCatList(e) {
    const key = e.currentTarget.dataset.cat;
    const st = this._state;
    if (!st || !key) return;
    const cat = st.catsByKey.get(key);
    if (!cat) return;
    this._lastStackIds = null;
    st.listCat = key;
    const list = st.pointsBy.get(`${st.mapKey}|${key}`) || [];
    let found = 0;
    const byRegion = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      if (st.found.has(p.id)) found += 1;
      const rName = text.regionName(st.landplots, p) || '其他';
      let arr = byRegion.get(rName);
      if (!arr) {
        arr = [];
        byRegion.set(rName, arr);
      }
      arr.push({
        id: p.id,
        title: p.t,
        sub: p.s || '',
        found: st.found.has(p.id),
      });
    }
    const ordered = list.some((p) => p.ord != null);
    const sections = ordered
      ? [
          {
            region: '',
            count: list.length,
            items: list.map((p) => ({ id: p.id, title: p.t, sub: p.s || '', found: st.found.has(p.id) })),
          },
        ]
      : Array.from(byRegion.entries()).map(([region, items]) => ({ region, count: items.length, items }));

    this.setData({
      sheet: 'list',
      sheetTall: false,
      searchFocus: false,
      listView: {
        key,
        name: cat.name,
        en: (cat.en || '').toUpperCase(),
        chip: makeChip(cat, null),
        countText: found ? `${found}/${list.length}` : String(list.length),
        desc: text.splitParagraphs(cat.desc),
        note: cat.note || '',
        sections,
      },
    });
  },

  onToggleHideFound() {
    const st = this._state;
    if (!st) return;
    st.hideFound = !st.hideFound;
    this._persist('hideFound');
    this._syncPanelData();
    this._requestRender();
  },

  onResetFound() {
    const st = this._state;
    if (!st || !st.found.size) return;
    wx.showModal({
      title: '清除已标记',
      content: `确定清除全部 ${st.found.size} 处已标记点位？`,
      confirmColor: '#e2907f',
      success: (res) => {
        if (!res.confirm) return;
        st.found.clear();
        this._persist('found');
        this._syncPanelData();
        if (this.data.sheet === 'point' && st.selectedId) this._syncPointView(st.selectedId, true);
        this._requestRender();
      },
    });
  },

  onRestoreDefaults() {
    const st = this._state;
    if (!st) return;
    st.enabled = new Set(st.defaultOn);
    this._persist('enabled');
    this._syncPanelData();
    this._requestRender();
    wx.showToast({ title: '已恢复默认图层', icon: 'none', duration: 1500 });
  },

  // ------------------------------------------------------- stack & point view
  _openStack(ids) {
    const st = this._state;
    const pts = ids.map((id) => st.byId.get(id)).filter(Boolean);
    if (!pts.length) return;
    this._lastStackIds = pts.map((p) => p.id);
    const ys = pts.map((p) => p.w[1]);
    const showAlt = ys.length > 1 && Math.max(...ys) - Math.min(...ys) >= 2;
    this.setData({
      sheet: 'stack',
      sheetTall: false,
      searchFocus: false,
      stackView: {
        count: pts.length,
        hint: showAlt ? '按优先级排序，已标出海拔高度 Y 以区分上下层。' : '按优先级排序，点击查看详情。',
        items: pts.map((p) => {
          const cat = st.catsByKey.get(p.c);
          return {
            id: p.id,
            title: p.n > 1 ? `${p.t} ×${p.n}` : p.t,
            meta: text.joinMeta([cat.name, p.s, showAlt ? `Y ${text.fmt(p.w[1])}` : '', text.regionName(st.landplots, p)], p.t),
            chip: makeChip(cat, p),
            found: st.found.has(p.id),
          };
        }),
      },
    });
  },

  onPickSearchResult(e) {
    const id = e.currentTarget.dataset.id;
    this._lastStackIds = null;
    this._selectPoint(id, true);
  },

  onPickListPoint(e) {
    const id = e.currentTarget.dataset.id;
    const st = this._state;
    const p = st && st.byId.get(id);
    if (p && !st.enabled.has(p.c)) {
      st.enabled.add(p.c);
      this._persist('enabled');
    }
    this._lastStackIds = null;
    this._selectPoint(id, true);
  },

  onPickStackPoint(e) {
    const id = e.currentTarget.dataset.id;
    this._selectPoint(id, false);
  },

  onBackToLayers() {
    this._syncPanelData();
    this.setData({ sheet: 'layers', sheetTall: false, searchFocus: false });
  },

  onBackToStack() {
    if (this._lastStackIds && this._lastStackIds.length > 1) {
      this._openStack(this._lastStackIds);
    }
  },

  _selectPoint(id, pan) {
    const st = this._state;
    const p = st && st.byId.get(id);
    if (!p) return;
    if (p.m !== st.mapKey) {
      this._switchMap(p.m, false);
    }
    st.selectedId = p.id;
    if (p.head && assets.subpackageForPath(p.head) === 'pkg-heads' && !this._headReady) {
      this._ensureHeadSubpackage();
    }
    this._syncPointView(p.id);
    if (pan) {
      const targetZ = Math.max(this.engine.zoom, 3.35);
      this.engine.flyTo(p.x, p.y, targetZ, this._viewPadding('point', false), 420);
    }
    this._requestRender();
  },

  _syncPointView(id, preserveTall) {
    const st = this._state;
    const p = st.byId.get(id);
    if (!p) return;
    const cat = st.catsByKey.get(p.c);
    const tx = p.tx ? st.texts[p.tx] : null;
    const sibs = st.pointsBy.get(`${p.m}|${p.c}`) || [p];
    const idx = Math.max(0, sibs.indexOf(p));
    const found = st.found.has(p.id);
    const rName = text.regionName(st.landplots, p);
    const hName = text.hubName(st.hubs, p);
    const facts = [];
    if (rName) facts.push({ label: '区域', value: rName, copy: false });
    if (hName) facts.push({ label: '据点', value: hName, copy: false });
    facts.push({
      label: '坐标',
      value: `X ${text.fmt(p.w[0])} · Y ${text.fmt(p.w[1])} · Z ${text.fmt(p.w[2])}`,
      copy: true,
    });
    if (p.n > 1) facts.push({ label: '数量', value: `${p.n} 处相邻刷新点`, copy: false });

    const headPkg = p.head ? assets.subpackageForPath(p.head) : null;
    const portraitSrc =
      p.head && cat.style !== 'frame' && p.body && (!headPkg || assets.isSubpackageReady(headPkg))
        ? assets.resolveAssetUrl(p.head)
        : '';

    let textBlock = null;
    if (tx) {
      if (tx.kind === 'dialogue' || tx.kind === 'monologue') {
        textBlock = {
          mode: 'lines',
          heading: tx.kind === 'dialogue' ? '对白' : '旁白',
          lines: (tx.lines || []).map(([who, say]) => ({ who: who || '', say: say || '' })),
        };
      } else if (tx.body) {
        textBlock = {
          mode: 'prose',
          heading: '正文',
          author: tx.author || '',
          paragraphs: text.splitParagraphs(tx.body),
        };
      }
    }

    const rewards = (p.rw || []).map(([name, count, icon]) => ({
      name,
      count,
      icon: icon ? assets.resolveAssetUrl(icon) : '',
    }));

    const meta = [];
    if (p.meta) {
      for (let i = 0; i < p.meta.length; i += 1) {
        meta.push({ label: p.meta[i][0], value: p.meta[i][1] });
      }
    }

    const descParas = text.splitParagraphs(cat.desc);
    this.setData({
      sheet: 'point',
      sheetTall: preserveTall ? this.data.sheetTall : false,
      searchFocus: false,
      enabledCount: this._enabledCountOnMap(),
      pointView: {
        id: p.id,
        title: p.t,
        en: (tx && tx.en) || '',
        sub: p.s && !(tx && tx.lines) ? p.s : '',
        catName: cat.name,
        catEn: (cat.en || '').toUpperCase(),
        chip: makeChip(cat, p),
        hasBackStack: Boolean(this._lastStackIds && this._lastStackIds.length > 1),
        facts,
        showPortraitSlot: Boolean(p.head && cat.style !== 'frame' && p.body),
        portraitLong: Boolean(p.body && p.body.length > 90),
        portraitSrc,
        body: text.splitParagraphs(p.body),
        textBlock,
        rewards,
        descLabel: cat.style === 'item' ? '道具描述' : '图例原文',
        descParas,
        note: cat.note || '',
        meta,
        found,
        canStep: sibs.length > 1,
        stepText: `${idx + 1} / ${sibs.length}`,
      },
    });
  },

  onLocatePoint() {
    const st = this._state;
    const p = st && st.selectedId ? st.byId.get(st.selectedId) : null;
    if (!p) return;
    this.setData({ sheetTall: false });
    this.engine.flyTo(p.x, p.y, Math.max(this.engine.zoom, 4), this._viewPadding('point', false), 360);
    this._requestRender();
  },

  onCopyCoords() {
    const st = this._state;
    const p = st && st.selectedId ? st.byId.get(st.selectedId) : null;
    if (!p) return;
    wx.setClipboardData({
      data: text.fmtCopyCoords(p.w),
      success() {
        wx.showToast({ title: '坐标已复制', icon: 'none', duration: 1500 });
      },
    });
  },

  onToggleFound() {
    const st = this._state;
    const p = st && st.selectedId ? st.byId.get(st.selectedId) : null;
    if (!p) return;
    if (st.found.has(p.id)) st.found.delete(p.id);
    else st.found.add(p.id);
    this._persist('found');
    this._syncPointView(p.id, true);
    this._requestRender();
  },

  onStepSibling(e) {
    const dir = Number(e.currentTarget.dataset.dir || 1);
    const st = this._state;
    const p = st && st.selectedId ? st.byId.get(st.selectedId) : null;
    if (!p) return;
    const sibs = st.pointsBy.get(`${p.m}|${p.c}`) || [p];
    if (sibs.length < 2) return;
    const nextIdx = (sibs.indexOf(p) + dir + sibs.length) % sibs.length;
    this._lastStackIds = null;
    this._selectPoint(sibs[nextIdx].id, true);
  },

  noop() {},
});
