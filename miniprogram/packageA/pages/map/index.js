// pages/map/index.js - Canvas互动地图核心页面
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')
const MAP_DATA = require('../../../utils/map-data.js')
const app = getApp()

const TILE_SIZE = CONFIG.TILE.SIZE

Page({
  data: {
    canvasWidth: 375,
    canvasHeight: 667,
    currentRegion: {},
    layers: [],
    markers: [],
    visibleLayers: {},
    collectedCount: 0,
    currentVersion: CONFIG.GAME_VERSION,
    zoom: CONFIG.TILE.DEFAULT_ZOOM,
    showLayerPanel: false,
    selectedMarker: null,
    clusterPopup: null,
    spoilerModalVisible: false,
    pendingMarker: null,
    reportModalVisible: false,
    reportText: '',
    reportingMarker: null,
    mapLoading: true,
    isLowDevice: false,
    isDemo: false,
    // ===== 物资筛选侧边栏 =====
    // 未自定义时默认全显；一旦玩家勾选过，就只显示选中的物资。
    // 选择只存本机（本小程序无登录体系，不上传用户标识）。
    visibleGroups: [],
    resourceSearch: '',
    selectedResources: {},
    resourceCustomized: false,
    resourceTotal: 0,
    resourceSelectedCount: 0,
    visibleMarkerCount: 0,
    onlySelectedMode: false
  },

  // 非响应式数据（不放在data里避免频繁setData）
  _ctx: null,
  _canvas: null,
  _dpr: 2,
  _offsetX: 0,
  _offsetY: 0,
  _touching: false,
  _moved: false,
  _lastTouchX: 0,
  _lastTouchY: 0,
  _lastPinchDist: 0,
  _lastPinchZoom: 2,
  _lastMoveTime: 0,
  _tileImages: {},
  _mapImage: null,
  _imageSrc: '',
  _renderRAF: null,
  _needsRender: false,
  _collectedIds: [],
  _catalog: null, // 物资目录（非响应式，避免大对象进 setData）

  onLoad(options) {
    this.data.currentVersion = app.globalData.gameVersion
    this.setData({ isLowDevice: app.globalData.isLowDevice })
    this.initCanvasSize()
    this.loadMapData(options.regionId)
    util.track('map_open', { regionId: options.regionId || 'default' })
  },

  // ============ 弹窗开关（WXML 事件绑定必须是函数） ============
  // 沿用 showLayerPanel 命名：该开关已从「粗粒度图层面板」升级为「物资筛选侧边栏」
  toggleLayerPanel() {
    this.setData({ showLayerPanel: !this.data.showLayerPanel })
  },
  closeLayerPanel() {
    this.setData({ showLayerPanel: false })
    // 收起侧边栏时把刚勾选的物资带进视野（选完立刻能看到结果）
    this.fitViewToMarkers(this.getVisibleMarkers())
  },
  closeMarker() {
    this.setData({ selectedMarker: null })
  },
  closeCluster() {
    this.setData({ clusterPopup: null })
  },
  closeSpoiler() {
    this.setData({ spoilerModalVisible: false })
  },
  closeReport() {
    this.setData({ reportModalVisible: false })
  },

  onReady() {
    // 页面渲染完成后初始化Canvas
    setTimeout(() => this.initCanvas(), 100)
  },

  onUnload() {
    if (this._renderRAF) {
      if (this._canvas && this._canvas.cancelAnimationFrame) {
        this._canvas.cancelAnimationFrame(this._renderRAF)
      } else {
        clearTimeout(this._renderRAF)
      }
    }
  },

  // 初始化Canvas尺寸（2倍DPR）
  initCanvasSize() {
    try {
      const sysInfo = wx.getSystemInfoSync()
      this.data.canvasWidth = sysInfo.windowWidth
      this.data.canvasHeight = sysInfo.windowHeight
      this._dpr = Math.min(sysInfo.pixelRatio || 2, 2)
      this.setData({
        canvasWidth: sysInfo.windowWidth,
        canvasHeight: sysInfo.windowHeight
      })
    } catch (e) {
      this._dpr = 2
    }
  },

  // 加载地图数据：云函数优先，任一缺失/失败则整体降级到本地示意数据
  // 数据源与坐标归一化统一收敛到 utils/map-data.js，页面只负责渲染
  loadMapData(regionId) {
    const version = this.data.currentVersion
    MAP_DATA.fetchMapData({
      callCloud: util.callCloud,
      regionId: regionId,
      version: version
    }).then((data) => {
      const visibleLayers = {}
      data.layers.forEach(l => { visibleLayers[l._id] = l.defaultVisible !== false })

      // 收集进度仅存本机（不上传用户标识）；云未返回时读本机记录兜底
      let collectedIds = data.collectedIds || []
      if (!collectedIds.length) {
        try {
          const localIds = wx.getStorageSync('map_local_collected_' + version)
          if (Array.isArray(localIds)) collectedIds = localIds
        } catch (e) {}
      }

      const markers = data.markers.map(m => {
        const layer = data.layers.find(l => l._id === m.layerId)
        return {
          ...m,
          layerName: layer ? layer.name : '',
          layerColor: layer ? layer.color : '',
          collected: collectedIds.indexOf(m._id) >= 0
        }
      })

      const region = data.regions[0] || { name: '互动地图' }
      // 物资目录 + 恢复本机上次勾选（同一物资多个刷新点合并为一条可勾选项）
      const catalog = MAP_DATA.buildResourceCatalog(markers, data.layers)
      this._catalog = catalog
      const saved = this.restoreSelection(catalog.keys)
      this._collectedIds = collectedIds
      this.setData({
        currentRegion: region,
        layers: data.layers,
        markers: markers,
        visibleLayers: visibleLayers,
        collectedCount: markers.filter(m => m.collected).length,
        isDemo: data.isDemo,
        mapLoading: false,
        selectedResources: saved.selected,
        resourceCustomized: saved.customized
      })
      this.rebuildSidebarView()
      this.loadRegionImage(region)
      // 数据到位后按可见点位适配视图，保证一进页面就能看到点位
      this.fitViewToMarkers(this.getVisibleMarkers())
    })
  },

  // ============ 物资筛选侧边栏 ============
  // 恢复本机勾选；忽略已不在当前目录里的旧 key（换版本/换底图后不会产生脏选择）
  restoreSelection(validKeys) {
    let saved = null
    try {
      saved = wx.getStorageSync('map_resource_selection_' + this.data.currentVersion)
    } catch (e) {}
    const valid = {}
    ;(validKeys || []).forEach(k => { valid[k] = true })
    const selected = {}
    if (saved && saved.customized && saved.selected && typeof saved.selected === 'object') {
      Object.keys(saved.selected).forEach(k => {
        if (valid[k] && saved.selected[k] === true) selected[k] = true
      })
      return { selected: selected, customized: true }
    }
    return { selected: selected, customized: false }
  },

  persistSelection() {
    try {
      wx.setStorageSync('map_resource_selection_' + this.data.currentVersion, {
        customized: this.data.resourceCustomized,
        selected: this.data.selectedResources
      })
    } catch (e) {}
  },

  // 统一重算侧边栏视图：分组总闸、逐项勾选态、搜索/只看已选过滤、计数
  rebuildSidebarView() {
    // 每次重算目录，保证「已收集」标记、点位数量随收集操作实时更新
    this._catalog = MAP_DATA.buildResourceCatalog(this.data.markers, this.data.layers)
    const catalog = this._catalog
    const selected = this.data.selectedResources
    const customized = this.data.resourceCustomized
    const groupOn = this.data.visibleLayers
    const kw = (this.data.resourceSearch || '').trim().toLowerCase()
    const only = this.data.onlySelectedMode

    const groups = catalog.groups.map(g => {
      const items = g.items.filter(it => {
        const checked = customized ? selected[it.id] === true : true
        if (only && !checked) return false
        if (!kw) return true
        return (it.title + ' ' + it.desc + ' ' + g.name).toLowerCase().indexOf(kw) >= 0
      }).map(it => Object.assign({}, it, {
        checked: customized ? selected[it.id] === true : true
      }))
      return Object.assign({}, g, { on: groupOn[g.id] !== false, items: items, matched: items.length })
    }).filter(g => g.items.length > 0)

    const selectedCount = customized
      ? catalog.keys.filter(k => selected[k] === true).length
      : catalog.total
    const visibleMarkerCount = MAP_DATA.filterBySelection(this.data.markers, {
      selected: selected, customized: customized, groupOn: groupOn
    }).length

    this.setData({
      visibleGroups: groups,
      resourceTotal: catalog.total,
      resourceSelectedCount: selectedCount,
      visibleMarkerCount: visibleMarkerCount
    })
  },

  // 底图加载（可插拔）：region.image 为空时走示意网格
  // 支持本地路径 /images/... 与 cloud:// fileID（后者先换临时链接，Canvas 不能直接吃 fileID）
  loadRegionImage(region) {
    const src = region && region.image
    if (!src) {
      this._mapImage = null
      this._imageSrc = ''
      this.scheduleRender()
      return
    }
    if (this._imageSrc === src && this._mapImage) return
    this._imageSrc = src

    const finish = (url) => {
      if (!this._canvas || !this._canvas.createImage) return
      const img = this._canvas.createImage()
      img.onload = () => { this._mapImage = img; this.scheduleRender() }
      img.onerror = () => { this._mapImage = null; this.scheduleRender() }
      img.src = url
    }
    if (src.indexOf('cloud://') === 0 && wx.cloud && wx.cloud.getTempFileURL) {
      wx.cloud.getTempFileURL({ fileList: [src] }).then(res => {
        const f = res.fileList && res.fileList[0]
        if (f && f.tempFileURL) finish(f.tempFileURL)
        else { this._mapImage = null; this.scheduleRender() }
      }).catch(() => { this._mapImage = null; this.scheduleRender() })
    } else {
      finish(src)
    }
  },

  // 初始化Canvas 2d上下文
  initCanvas() {
    const query = wx.createSelectorQuery()
    query.select('#mapCanvas').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) {
        console.error('[地图] Canvas节点获取失败')
        return
      }
      this._canvas = res[0].node
      this._ctx = this._canvas.getContext('2d')
      this._canvas.width = this.data.canvasWidth * this._dpr
      this._canvas.height = this.data.canvasHeight * this._dpr
      this._ctx.scale(this._dpr, this._dpr)
      // onLoad 取数可能早于 Canvas 就绪，这里补一次底图加载
      this.loadRegionImage(this.data.currentRegion)
      this.resetView()
      this.startRenderLoop()
    })
  },

  resetView() {
    // 「⟲」语义：回到当前可见点位的全览，而不是固定 zoom=2
    // （zoom=2 时世界边长 2048px 远大于屏幕，绝大多数点位会落在视口外）
    this.fitViewToMarkers(this.getVisibleMarkers())
  },

  /**
   * 视图自适应：把一组点位整体装进屏幕并居中。
   * 与 renderMarkers 的坐标公式严格同口径：
   *   worldSize = TILE_SIZE * 2^zoom
   *   screenX   = x / WORLD_UNITS * worldSize + offsetX
   * 这样修复「数据/筛选都正常，但点位全在视口外，看起来像没显示」的问题。
   */
  fitViewToMarkers(markers) {
    const W = this.data.canvasWidth
    const H = this.data.canvasHeight
    const margin = 28
    const list = (markers || []).filter(m => m && m.status !== 'deprecated')

    let minX = 0, maxX = MAP_DATA.WORLD_UNITS
    let minY = 0, maxY = MAP_DATA.WORLD_UNITS
    if (list.length) {
      minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity
      list.forEach(m => {
        const x = Number(m.x) || 0, y = Number(m.y) || 0
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      })
    }
    // 单点位 / 密集点位时给一个最小跨度，避免无限放大
    const spanX = Math.max(maxX - minX, 64)
    const spanY = Math.max(maxY - minY, 64)

    const availW = Math.max(80, W - margin * 2)
    const availH = Math.max(80, H - margin * 2)
    const ratioX = availW * MAP_DATA.WORLD_UNITS / (spanX * TILE_SIZE)
    const ratioY = availH * MAP_DATA.WORLD_UNITS / (spanY * TILE_SIZE)
    let zoom = Math.log(Math.min(ratioX, ratioY)) / Math.LN2
    zoom = Math.max(CONFIG.TILE.MIN_ZOOM, Math.min(CONFIG.TILE.MAX_ZOOM, zoom))

    const worldSize = this.getWorldSize(zoom)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    this.data.zoom = zoom
    this._offsetX = W / 2 - cx / MAP_DATA.WORLD_UNITS * worldSize
    this._offsetY = H / 2 - cy / MAP_DATA.WORLD_UNITS * worldSize
    this.scheduleRender()
  },

  /**
   * 筛选变化后的兜底：仅当「可见点位一个都不在视口内」时才重新适配，
   * 避免打断玩家正在手动放大查看某个区域的视角。
   */
  ensureMarkersVisible() {
    const list = this.getVisibleMarkers()
    if (!list.length) return
    const W = this.data.canvasWidth
    const H = this.data.canvasHeight
    const worldSize = this.getWorldSize(this.data.zoom)
    const inView = list.some(m => {
      const sx = (m.x / MAP_DATA.WORLD_UNITS) * worldSize + this._offsetX
      const sy = (m.y / MAP_DATA.WORLD_UNITS) * worldSize + this._offsetY
      return sx >= 0 && sx <= W && sy >= 0 && sy <= H
    })
    if (!inView) this.fitViewToMarkers(list)
  },

  getWorldSize(z) {
    return TILE_SIZE * Math.pow(2, z)
  },

  // 渲染循环（脏标记：画面无变化时跳过重绘，静止时不做任何Canvas绘制）
  startRenderLoop() {
    const loop = () => {
      if (this._needsRender) {
        this._needsRender = false
        this.render()
      }
      if (this._canvas && this._canvas.requestAnimationFrame) {
        this._renderRAF = this._canvas.requestAnimationFrame(loop)
      } else {
        this._renderRAF = setTimeout(loop, 16)
      }
    }
    loop()
  },

  scheduleRender() {
    // 标记画面已变化，下一帧执行一次重绘
    this._needsRender = true
  },

  // 核心渲染
  render() {
    if (!this._ctx) return
    const ctx = this._ctx
    const w = this.data.canvasWidth
    const h = this.data.canvasHeight

    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#0A0C14'
    ctx.fillRect(0, 0, w, h)

    this.renderTiles(ctx, w, h)
    this.renderMarkers(ctx, w, h)

    // 玩家清空了物资选择：给一句明确指引，避免误以为地图数据丢了
    if (this.data.resourceCustomized && this.data.visibleMarkerCount === 0) {
      ctx.fillStyle = 'rgba(247,249,255,0.78)'
      ctx.font = '14px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('当前未勾选任何物资', w / 2, h / 2 - 12)
      ctx.fillStyle = 'rgba(170,184,222,0.7)'
      ctx.font = '12px sans-serif'
      ctx.fillText('点左侧「物资」挑选要显示的条目', w / 2, h / 2 + 14)
      ctx.textAlign = 'left'
    }
  },

  // 渲染底图：region.image 有图就画真实底图，无图画增强示意网格（带明确水印）
  renderTiles(ctx, w, h) {
    const zoom = this.data.zoom
    // 世界尺寸与 renderMarkers 的 (x/512)*TILE_SIZE*2^zoom 严格对齐
    const worldSize = TILE_SIZE * Math.pow(2, zoom)
    const ox = this._offsetX
    const oy = this._offsetY

    if (this._mapImage) {
      const img = this._mapImage
      const ratio = (img.width && img.height) ? img.height / img.width : 1
      const drawW = worldSize
      const drawH = worldSize * ratio
      ctx.drawImage(img, ox, oy, drawW, drawH)
      ctx.strokeStyle = 'rgba(90,230,255,0.35)'
      ctx.lineWidth = 2
      ctx.strokeRect(ox, oy, drawW, drawH)
      return
    }

    // —— 示意网格（无官方底图素材时的占位，绝不冒充正式地图）——
    const z = Math.round(zoom)
    const scale = Math.pow(2, zoom - z)
    const gridSize = TILE_SIZE * scale
    const startX = ox % gridSize
    const startY = oy % gridSize

    ctx.strokeStyle = 'rgba(90,230,255,0.08)'
    ctx.lineWidth = 1
    for (let x = startX; x < w; x += gridSize) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
    }
    for (let y = startY; y < h; y += gridSize) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
      ctx.stroke()
    }

    // 世界边界 + 中心十字（缩放/拖动时的视觉参照）
    ctx.strokeStyle = 'rgba(90,230,255,0.35)'
    ctx.lineWidth = 2
    ctx.strokeRect(ox, oy, worldSize, worldSize)
    ctx.strokeStyle = 'rgba(230,208,136,0.25)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(ox + worldSize / 2, oy)
    ctx.lineTo(ox + worldSize / 2, oy + worldSize)
    ctx.moveTo(ox, oy + worldSize / 2)
    ctx.lineTo(ox + worldSize, oy + worldSize / 2)
    ctx.stroke()

    // 区域名：字号随世界尺寸缩放并挪到顶部，避免自适应缩小后 42px 大字盖住中间点位
    // （页面导航栏已有标题，这里只作画布内的轻量参照）
    const labelSize = Math.max(16, Math.min(42, Math.round(worldSize * 0.055)))
    ctx.fillStyle = 'rgba(90,230,255,0.32)'
    ctx.font = 'bold ' + labelSize + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(this.data.currentRegion.name || '互动地图',
      ox + worldSize / 2, oy + labelSize + 16)

    // 屏幕固定水印：任何缩放/拖动位置都能看出这是示意内容
    ctx.fillStyle = 'rgba(230,208,136,0.55)'
    ctx.font = '13px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('示意底图 · 待接入官方地图素材', w / 2, h - 40)
    ctx.fillStyle = 'rgba(170,184,222,0.45)'
    ctx.font = '11px sans-serif'
    ctx.fillText('0 – 512 归一化坐标 · 双指缩放 / 单指拖动', w / 2, h - 20)
    ctx.textAlign = 'left'
  },

  // 可见点位 = 图层总闸 + 物资勾选（两级叠加，统一收敛到 map-data.js 纯函数）
  getVisibleMarkers() {
    return MAP_DATA.filterBySelection(this.data.markers, {
      selected: this.data.selectedResources,
      customized: this.data.resourceCustomized,
      groupOn: this.data.visibleLayers
    })
  },

  // 渲染点位
  renderMarkers(ctx, w, h) {
    const z = this.data.zoom
    const scale = Math.pow(2, z)
    const worldSize = this.getWorldSize(Math.floor(z))
    const markers = this.getVisibleMarkers()
    const withPos = []

    markers.forEach(m => {
      const sx = (m.x / 512) * TILE_SIZE * scale + this._offsetX
      const sy = (m.y / 512) * TILE_SIZE * scale + this._offsetY
      // 视口裁剪
      if (sx < -50 || sx > w + 50 || sy < -50 || sy > h + 50) return
      withPos.push({ ...m, screenX: sx, screenY: sy })
    })

    // 聚合（>500）
    const displayList = this.clusterMarkers(withPos)

    displayList.forEach(item => {
      if (item.cluster) {
        this.renderCluster(ctx, item)
      } else {
        this.renderMarker(ctx, item)
      }
    })
  },

  // 点位聚合
  clusterMarkers(markers) {
    if (markers.length <= CONFIG.TILE.CLUSTER_THRESHOLD) {
      return markers.map(m => ({ ...m, cluster: false }))
    }
    // 简单网格聚合
    const gridSize = 60
    const grid = {}
    markers.forEach(m => {
      const gx = Math.floor(m.screenX / gridSize)
      const gy = Math.floor(m.screenY / gridSize)
      const key = gx + '_' + gy
      if (!grid[key]) grid[key] = { markers: [], sx: 0, sy: 0 }
      grid[key].markers.push(m)
      grid[key].sx += m.screenX
      grid[key].sy += m.screenY
    })
    return Object.values(grid).map(g => {
      if (g.markers.length === 1) return { ...g.markers[0], cluster: false }
      return {
        cluster: true,
        screenX: g.sx / g.markers.length,
        screenY: g.sy / g.markers.length,
        count: g.markers.length,
        markers: g.markers
      }
    })
  },

  // 渲染单个点位
  renderMarker(ctx, m) {
    const x = m.screenX
    const y = m.screenY
    const collected = m.collected
    const isSpoiler = m.isSpoiler && app.globalData.spoilerEnabled

    // 冰蓝柔光（低性能设备关闭）
    if (!this.data.isLowDevice) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 16)
      glow.addColorStop(0, 'rgba(90,230,255,0.35)')
      glow.addColorStop(1, 'rgba(90,230,255,0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(x, y, 16, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.beginPath()
    ctx.arc(x, y, collected ? 7 : 6, 0, Math.PI * 2)
    if (collected) {
      ctx.fillStyle = '#E6D088'
      ctx.strokeStyle = '#F7F9FF'
    } else if (isSpoiler) {
      ctx.fillStyle = '#6951FF'
      ctx.strokeStyle = 'rgba(105,81,255,0.7)'
    } else {
      ctx.fillStyle = m.layerColor || 'rgba(90,230,255,0.9)'
      ctx.strokeStyle = 'rgba(105,81,255,0.6)'
    }
    ctx.lineWidth = 2
    ctx.fill()
    ctx.stroke()

    // 高缩放显示标题
    if (this.data.zoom >= 4 && !isSpoiler) {
      ctx.fillStyle = '#F7F9FF'
      ctx.font = '12px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(m.title, x, y - 14)
    }
  },

  // 渲染聚合点
  renderCluster(ctx, c) {
    ctx.beginPath()
    ctx.arc(c.screenX, c.screenY, 18, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(105,81,255,0.25)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(90,230,255,0.6)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = '#5AE6FF'
    ctx.font = 'bold 14px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(c.count, c.screenX, c.screenY)
    ctx.textBaseline = 'alphabetic'
  },

  // ============ 触摸事件 ============
  onTouchStart(e) {
    if (!e.touches || e.touches.length === 0) return
    this._touching = true
    this._moved = false
    if (e.touches.length === 1) {
      this._lastTouchX = e.touches[0].x
      this._lastTouchY = e.touches[0].y
    } else if (e.touches.length === 2) {
      this._lastPinchDist = this.getTouchDist(e.touches)
      this._lastPinchZoom = this.data.zoom
    }
  },

  // touchmove 16ms节流
  onTouchMove(e) {
    if (!this._touching) return
    const now = Date.now()
    if (now - this._lastMoveTime < 16) return
    this._lastMoveTime = now

    if (e.touches.length === 1) {
      const dx = e.touches[0].x - this._lastTouchX
      const dy = e.touches[0].y - this._lastTouchY
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this._moved = true
      this._offsetX += dx
      this._offsetY += dy
      this._lastTouchX = e.touches[0].x
      this._lastTouchY = e.touches[0].y
      this.scheduleRender()
    } else if (e.touches.length === 2) {
      const dist = this.getTouchDist(e.touches)
      const ratio = dist / this._lastPinchDist
      let newZoom = this._lastPinchZoom * ratio
      newZoom = Math.max(CONFIG.TILE.MIN_ZOOM, Math.min(CONFIG.TILE.MAX_ZOOM, newZoom))
      // 以双指中心为锚点补偿偏移：缩放时手指下的地图位置保持不动
      const cx = (e.touches[0].x + e.touches[1].x) / 2
      const cy = (e.touches[0].y + e.touches[1].y) / 2
      const k = Math.pow(2, newZoom - this.data.zoom)
      this._offsetX = cx - (cx - this._offsetX) * k
      this._offsetY = cy - (cy - this._offsetY) * k
      // zoom 未绑定到 WXML，直接写 data 避免 setData 开销
      this.data.zoom = newZoom
      this._moved = true
      this.scheduleRender()
    }
  },

  onTouchEnd(e) {
    this._touching = false
    if (!this._moved && e.changedTouches && e.changedTouches.length > 0) {
      this.handleTap(e.changedTouches[0].x, e.changedTouches[0].y)
    }
  },

  getTouchDist(touches) {
    const dx = touches[0].x - touches[1].x
    const dy = touches[0].y - touches[1].y
    return Math.sqrt(dx * dx + dy * dy)
  },

  // 点击命中检测
  handleTap(tapX, tapY) {
    const z = this.data.zoom
    const scale = Math.pow(2, z)
    const markers = this.getVisibleMarkers()
    const w = this.data.canvasWidth
    const h = this.data.canvasHeight
    const withPos = []

    markers.forEach(m => {
      const sx = (m.x / 512) * TILE_SIZE * scale + this._offsetX
      const sy = (m.y / 512) * TILE_SIZE * scale + this._offsetY
      if (sx < -50 || sx > w + 50 || sy < -50 || sy > h + 50) return
      withPos.push({ ...m, screenX: sx, screenY: sy })
    })

    const displayList = this.clusterMarkers(withPos)

    for (const item of displayList) {
      const dx = tapX - item.screenX
      const dy = tapY - item.screenY
      if (dx * dx + dy * dy < 400) {
        if (item.cluster) {
          this.setData({ clusterPopup: item })
          return
        }
        this.onMarkerTap({ currentTarget: { dataset: { marker: item } } })
        return
      }
    }
  },

  // 点位点击
  onMarkerTap(e) {
    const marker = e.currentTarget.dataset.marker
    util.track('map_marker_click', { markerId: marker._id, layerId: marker.layerId })
    // 剧透二次警告
    if (marker.isSpoiler && app.globalData.spoilerEnabled) {
      this.setData({ pendingMarker: marker, spoilerModalVisible: true })
      return
    }
    this.setData({ selectedMarker: marker })
  },

  confirmSpoilerMarker() {
    this.setData({ spoilerModalVisible: false, selectedMarker: this.data.pendingMarker, pendingMarker: null })
  },

  // 缩放
  zoomIn() { this.zoomBy(0.5) },
  zoomOut() { this.zoomBy(-0.5) },

  // 以屏幕中心为锚点缩放，避免点位随缩放漂出视野
  zoomBy(delta) {
    const oldZoom = this.data.zoom
    const z = Math.max(CONFIG.TILE.MIN_ZOOM, Math.min(CONFIG.TILE.MAX_ZOOM, oldZoom + delta))
    if (z === oldZoom) return
    const k = Math.pow(2, z - oldZoom)
    const cx = this.data.canvasWidth / 2
    const cy = this.data.canvasHeight / 2
    this._offsetX = cx - (cx - this._offsetX) * k
    this._offsetY = cy - (cy - this._offsetY) * k
    this.data.zoom = z
    this.scheduleRender()
  },

  // ===== 物资筛选交互 =====
  // 勾选/取消某个具体物资；自动打开所属图层总闸，避免「勾了却看不到」
  toggleResource(e) {
    const key = e.currentTarget.dataset.key
    if (!key) return
    const selected = Object.assign({}, this.data.selectedResources)
    selected[key] = !selected[key]
    const groupOn = Object.assign({}, this.data.visibleLayers)
    if (selected[key]) groupOn[key.split('|')[0]] = true
    this.setData({ selectedResources: selected, resourceCustomized: true, visibleLayers: groupOn })
    this.persistSelection()
    this.rebuildSidebarView()
    this.scheduleRender()
    this.ensureMarkersVisible()
    util.track('map_resource_toggle', { key: key, selected: selected[key] })
  },

  // 整组总闸（沿用原图层开关语义）；打开整组时把该组物资一并勾上
  onGroupToggle(e) {
    const id = e.currentTarget.dataset.id
    const groupOn = Object.assign({}, this.data.visibleLayers)
    groupOn[id] = e.detail ? !!e.detail.value : !groupOn[id]
    if (groupOn[id] && this.data.resourceCustomized && this._catalog) {
      const selected = Object.assign({}, this.data.selectedResources)
      this._catalog.keys.forEach(k => { if (k.split('|')[0] === id) selected[k] = true })
      this.setData({ selectedResources: selected })
      this.persistSelection()
    }
    this.setData({ visibleLayers: groupOn })
    this.rebuildSidebarView()
    this.scheduleRender()
    this.ensureMarkersVisible()
    util.track('map_layer_toggle', { layerId: id, visible: groupOn[id] })
  },

  selectAllResources() {
    if (!this._catalog) return // 数据未加载完，避免空指针
    const selected = {}
    const groupOn = Object.assign({}, this.data.visibleLayers)
    this._catalog.keys.forEach(k => { selected[k] = true })
    Object.keys(groupOn).forEach(id => { groupOn[id] = true })
    this.setData({ selectedResources: selected, resourceCustomized: true, visibleLayers: groupOn })
    this.afterBulkChange()
  },

  clearAllResources() {
    this.setData({ selectedResources: {}, resourceCustomized: true })
    this.afterBulkChange()
    wx.showToast({ title: '已清空，地图暂不显示点位', icon: 'none' })
  },

  // 反选基于「当前实际显示集合」：未自定义时视为全选，反选后为全不选
  invertResources() {
    if (!this._catalog) return
    const keys = this._catalog.keys
    const customized = this.data.resourceCustomized
    const current = customized ? this.data.selectedResources
      : keys.reduce((a, k) => { a[k] = true; return a }, {})
    const selected = {}
    keys.forEach(k => { if (current[k] !== true) selected[k] = true })
    const groupOn = Object.assign({}, this.data.visibleLayers)
    Object.keys(groupOn).forEach(id => { groupOn[id] = true })
    this.setData({ selectedResources: selected, resourceCustomized: true, visibleLayers: groupOn })
    this.afterBulkChange()
  },

  // 恢复默认：回到「未自定义 → 按图层默认全显」，并清掉本机偏好
  // 同时把图层总闸恢复成后台配置的 defaultVisible（全选/反选会临时打开隐藏图层）
  resetResources() {
    const groupOn = {}
    ;(this.data.layers || []).forEach(l => { groupOn[l._id] = l.defaultVisible !== false })
    this.setData({
      selectedResources: {}, resourceCustomized: false,
      resourceSearch: '', onlySelectedMode: false,
      visibleLayers: groupOn
    })
    this.afterBulkChange()
    wx.showToast({ title: '已恢复默认显示', icon: 'none' })
  },

  afterBulkChange() {
    this.persistSelection()
    this.rebuildSidebarView()
    this.scheduleRender()
    this.ensureMarkersVisible()
  },

  onResourceSearch(e) {
    this.setData({ resourceSearch: e.detail.value })
    this.rebuildSidebarView()
  },

  clearSearch() {
    this.setData({ resourceSearch: '' })
    this.rebuildSidebarView()
  },

  toggleOnlySelected() {
    this.setData({ onlySelectedMode: !this.data.onlySelectedMode })
    this.rebuildSidebarView()
  },

  // 收集（仅本地标记并持久化到本机：本小程序无登录体系，不向云端上传用户标识）
  toggleCollect() {
    const marker = this.data.selectedMarker
    if (!marker) return
    const next = !marker.collected
    // 同步更新 markers 数组：render() 从 data.markers 取数，只改 selectedMarker 画布不会变色
    const markers = this.data.markers.map(m =>
      m._id === marker._id ? { ...m, collected: next } : m)
    this.setData({
      markers: markers,
      selectedMarker: { ...marker, collected: next },
      collectedCount: markers.filter(m => m.collected).length
    })
    this.scheduleRender()
    this.saveLocalCollected()
    this.rebuildSidebarView() // 同步侧边栏里的「已收集」标记
    util.track('map_collect', { markerId: marker._id })
    wx.showToast({ title: next ? '已收集' : '已取消', icon: 'none' })
  },

  // 本地收集记录持久化（云不可用时收集进度不丢失）
  saveLocalCollected() {
    try {
      const key = 'map_local_collected_' + this.data.currentVersion
      const ids = this.data.markers.filter(m => m.collected).map(m => m._id)
      wx.setStorageSync(key, ids)
    } catch (e) {}
  },

  // 报错
  reportMarker() {
    this.setData({
      reportingMarker: this.data.selectedMarker,
      reportText: '',
      selectedMarker: null,
      reportModalVisible: true
    })
  },

  onReportInput(e) {
    this.setData({ reportText: e.detail.value })
  },

  submitReport() {
    if (!this.data.reportText.trim()) {
      wx.showToast({ title: '请填写错误描述', icon: 'none' })
      return
    }
    util.callCloud('feedback', {
      action: 'submit',
      type: 'map_error',
      desc: this.data.reportText,
      contentId: this.data.reportingMarker._id
    }).then(() => {
      wx.showToast({ title: '报错已提交，感谢反馈', icon: 'none' })
      this.setData({ reportModalVisible: false })
      util.track('feedback_submit', { type: 'map_error' })
    }).catch(() => {
      wx.showToast({ title: '提交失败，请稍后重试', icon: 'none' })
    })
  },

  onCanvasError() {
    wx.showModal({
      title: '提示',
      content: '当前设备Canvas渲染异常，部分功能可能受限',
      showCancel: false,
      confirmColor: '#6951FF'
    })
  },

  goBack() {
    util.safeBack()
  }
})
