// pages/map/index.js - Canvas互动地图核心页面
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')
const MOCK = require('../../../utils/mock.js')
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
    isLowDevice: false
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
  _renderRAF: null,
  _needsRender: false,
  _collectedIds: [],

  onLoad(options) {
    this.data.currentVersion = app.globalData.gameVersion
    this.setData({ isLowDevice: app.globalData.isLowDevice })
    this.initCanvasSize()
    this.loadMapData(options.regionId)
    util.track('map_open', { regionId: options.regionId || 'default' })
  },

  // ============ 弹窗开关（WXML 事件绑定必须是函数） ============
  toggleLayerPanel() {
    this.setData({ showLayerPanel: !this.data.showLayerPanel })
  },
  closeLayerPanel() {
    this.setData({ showLayerPanel: false })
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

  // 加载地图数据
  loadMapData(regionId) {
    Promise.all([
      util.callCloud('login', { action: 'getMapRegions', version: this.data.currentVersion }).catch(() => null),
      util.callCloud('login', { action: 'getMapLayers' }).catch(() => null),
      util.callCloud('collect-map', { action: 'getMarkers', regionId: regionId, version: this.data.currentVersion }).catch(() => null)
    ]).then(([regionRes, layerRes, markerRes]) => {
      let regions = MOCK.regions
      let layers = MOCK.layers
      let markers = MOCK.markers
      let collectedIds = []

      if (regionRes && regionRes.code === 0 && regionRes.data) regions = regionRes.data
      if (layerRes && layerRes.code === 0 && layerRes.data) layers = layerRes.data
      if (markerRes && markerRes.code === 0 && markerRes.data) {
        markers = markerRes.data.markers || []
        collectedIds = markerRes.data.collectedIds || []
      }
      // 云未返回收集数据（未登录/未部署）时，读取本机记录兜底
      if (!collectedIds.length) {
        try {
          const localIds = wx.getStorageSync('map_local_collected_' + this.data.currentVersion)
          if (Array.isArray(localIds)) collectedIds = localIds
        } catch (e) {}
      }

      const visibleLayers = {}
      layers.forEach(l => { visibleLayers[l._id] = l.defaultVisible !== false })

      // 关联图层名称
      markers = markers.map(m => {
        const layer = layers.find(l => l._id === m.layerId)
        return {
          ...m,
          layerName: layer ? layer.name : '',
          collected: collectedIds.includes(m._id)
        }
      })

      this._collectedIds = collectedIds
      this.setData({
        currentRegion: regions[0] || { name: '初始之地' },
        layers: layers,
        markers: markers,
        visibleLayers: visibleLayers,
        collectedCount: collectedIds.length,
        mapLoading: false
      })
      this.scheduleRender()
    })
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
      this.resetView()
      this.startRenderLoop()
    })
  },

  resetView() {
    this.data.zoom = CONFIG.TILE.DEFAULT_ZOOM
    const worldSize = this.getWorldSize(CONFIG.TILE.DEFAULT_ZOOM)
    this._offsetX = this.data.canvasWidth / 2 - worldSize / 2
    this._offsetY = this.data.canvasHeight / 2 - worldSize / 2
    this.scheduleRender()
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
  },

  // 渲染瓦片（mock模式下绘制网格背景）
  renderTiles(ctx, w, h) {
    const z = Math.round(this.data.zoom)
    const scale = Math.pow(2, this.data.zoom - z)
    const worldSize = this.getWorldSize(z)

    // 绘制网格背景（模拟瓦片）
    ctx.strokeStyle = 'rgba(90,230,255,0.08)'
    ctx.lineWidth = 1
    const gridSize = TILE_SIZE * scale
    const startX = this._offsetX % gridSize
    const startY = this._offsetY % gridSize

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

    // 绘制世界边界
    ctx.strokeStyle = 'rgba(90,230,255,0.35)'
    ctx.lineWidth = 2
    ctx.strokeRect(this._offsetX, this._offsetY, worldSize, worldSize)

    // 绘制区域名称
    ctx.fillStyle = 'rgba(90,230,255,0.5)'
    ctx.font = 'bold 48px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(this.data.currentRegion.name || '地图区域',
      this._offsetX + worldSize / 2, this._offsetY + worldSize / 2)
  },

  // 获取可见点位
  getVisibleMarkers() {
    const vl = this.data.visibleLayers
    return this.data.markers.filter(m => vl[m.layerId] !== false && m.status !== 'deprecated')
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
      ctx.fillStyle = 'rgba(90,230,255,0.9)'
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
  zoomIn() {
    let z = Math.min(CONFIG.TILE.MAX_ZOOM, this.data.zoom + 0.5)
    this.data.zoom = z
    this.scheduleRender()
  },
  zoomOut() {
    let z = Math.max(CONFIG.TILE.MIN_ZOOM, this.data.zoom - 0.5)
    this.data.zoom = z
    this.scheduleRender()
  },

  // 图层切换
  onLayerToggle(e) {
    const id = e.currentTarget.dataset.id
    const vl = this.data.visibleLayers
    vl[id] = !vl[id]
    this.setData({ visibleLayers: vl })
    this.scheduleRender()
    util.track('map_layer_toggle', { layerId: id, visible: vl[id] })
  },

  // 收集（仅本地标记并持久化到本机：本小程序无登录体系，不向云端上传用户标识）
  toggleCollect() {
    const marker = this.data.selectedMarker
    if (!marker) return
    marker.collected = !marker.collected
    const count = this.data.collectedCount + (marker.collected ? 1 : -1)
    this.setData({ selectedMarker: marker, collectedCount: count })
    this.scheduleRender()
    this.saveLocalCollected()
    util.track('map_collect', { markerId: marker._id })
    wx.showToast({ title: marker.collected ? '已收集' : '已取消', icon: 'none' })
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
