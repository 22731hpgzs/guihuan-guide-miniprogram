// pages/pv/index.js - PV专区
const util = require('../../../utils/util.js')
const MOCK = require('../../../utils/mock.js')

Page({
  data: {
    activeTab: 'video',
    pvList: [],
    wallpaperList: [],
    // 任务28：全局状态 'loading' | 'error'，空值为正常展示
    status: 'loading'
  },

  onLoad() {
    this.loadPVs()
  },

  loadPVs() {
    this.setData({ status: 'loading' })
    const fallback = () => {
      this.commitPV(this.formatData(MOCK.pvs || []), MOCK.wallpapers || [])
    }
    util.callCloud('login', { action: 'getPVs' }).then(res => {
      if (res && res.code === 0 && res.data) {
        const data = res.data
        const pvs = Array.isArray(data) ? data : (data.pvs || [])
        const wallpapers = Array.isArray(data) ? (MOCK.wallpapers || []) : (data.wallpapers || MOCK.wallpapers || [])
        this.commitPV(this.formatData(pvs), wallpapers)
      } else {
        fallback()
      }
    }).catch((err) => {
      // 任务28：真实网络异常且无数据 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err) && this.data.pvList.length === 0) {
        this.setData({ status: 'error' })
        return
      }
      fallback()
    })
  },

  // 任务28：网络异常重试
  onStatusRetry() {
    this.loadPVs()
  },

  formatData(list) {
    return (list || []).map(p => {
      // 迁移云存储后 cover 应为 fileID；历史/缓存里若残留包内路径，这里统一归一化，
      // 否则渲染层会去 __pageframe__ 找文件 → 404 → 灰块
      const q = util.normalizeCharImages(p)
      return {
        ...q,
        timeText: p.publishTime ? util.formatDate(p.publishTime, 'YYYY-MM-DD') : ''
      }
    })
  },

  // 图片加载优化：PV 列表 + 壁纸一次性批量换 https 链接（与首页/角色页共用缓存）
  commitPV(pvList, wallpaperList) {
    const ids = []
    pvList.forEach(p => ids.push(p && p.cover))
    wallpaperList.forEach(w => ids.push(w && w.cover))
    return util.resolveCloudUrls(ids).then(map => {
      this.setData({
        pvList: pvList.map(p => util.applyResolved(p, ['cover'], map)),
        wallpaperList: wallpaperList.map(w => util.applyResolved(w, ['cover'], map)),
        status: ''
      })
    })
  },

  // 封面加载失败：先尝试把包内路径改写成 fileID，仍失败才退回占位图
  onImgError(e) {
    var patch = e.currentTarget.dataset.patch
    if (!patch) return
    if (!this._imgErrSet) this._imgErrSet = {}
    if (this._imgErrSet[patch]) return
    this._imgErrSet[patch] = true
    var parts = String(patch).replace(/\[(\d+)\]/g, '.$1').split('.')
    var cur = this.data
    for (var i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined) { cur = ''; break }
      cur = cur[parts[i]]
    }
    var data = {}
    var cloud = (typeof cur === 'string' && cur) ? util.toCloudPath(cur) : ''
    data[patch] = (cloud && cloud !== cur) ? cloud : '/images/bg/empty-art.png'
    this.setData(data)
  },

  switchTab(e) {
    this.setData({ activeTab: e.currentTarget.dataset.tab })
  },

  // 点击PV：先确认再复制链接（避免突然弹窗打断操作）
  playPV(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    util.track('pv_play', { source: 'pv_list' })
    wx.showModal({
      title: '前往观看',
      content: '视频在B站官方源观看，将为你复制链接，粘贴到浏览器打开即可',
      confirmText: '复制链接',
      cancelText: '取消',
      confirmColor: '#6951FF',
      success: (res) => {
        if (res.confirm) {
          wx.setClipboardData({
            data: url,
            success: () => wx.showToast({ title: '链接已复制', icon: 'success' })
          })
        }
      }
    })
  },

  // 壁纸全屏预览（仅加载当前大图，控制内存）
  // cloud:// 不能直接给 previewImage / saveImageToPhotosAlbum，
  // 先换成临时 https 链接（同一 fileID 在会话内缓存，避免重复请求）
  resolveUrls(list) {
    if (!this._urlCache) this._urlCache = {}
    const cache = this._urlCache
    const pick = (u) => (u && cache[u]) ? cache[u] : u
    const need = (list || []).filter(u => u && u.indexOf('cloud://') === 0 && !cache[u])
    if (!need.length) return Promise.resolve((list || []).map(pick))
    return wx.cloud.getTempFileURL({ fileList: need }).then(res => {
      (res.fileList || []).forEach(f => {
        if (f.status === 0 && f.tempFileURL) cache[f.fileID] = f.tempFileURL
      })
      return (list || []).map(pick)
    }).catch(() => (list || []).map(pick))
  },

  previewWallpaper(e) {
    const index = e.currentTarget.dataset.index
    const raw = this.data.wallpaperList.map(w => w.cover)
    this.resolveUrls(raw).then(urls => {
      wx.previewImage({ current: urls[index], urls: urls })
    })
    util.track('wallpaper_preview', { index })
  },

  // 保存壁纸到相册
  saveWallpaper(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    util.track('wallpaper_save', { source: 'pv_zone' })
    // dataset 里是 cloud:// fileID，保存前必须先换成 https 临时链接
    this.resolveUrls([url]).then(list => {
      const real = list[0] || url
      wx.getSetting({
        success: (res) => {
          if (!res.authSetting['scope.writePhotosAlbum']) {
            wx.authorize({
              scope: 'scope.writePhotosAlbum',
              success: () => this.doSaveWallpaper(real),
              fail: () => this.openAuthTip()
            })
          } else {
            this.doSaveWallpaper(real)
          }
        }
      })
    })
  },

  openAuthTip() {
    wx.showModal({
      title: '需要相册权限',
      content: '保存壁纸需要授权访问相册',
      confirmText: '去设置',
      confirmColor: '#6951FF',
      success: (r) => { if (r.confirm) wx.openSetting() }
    })
  },

  doSaveWallpaper(url) {
    // 本地图片通过文件系统复制到用户数据目录后再保存
    const fs = wx.getFileSystemManager()
    const tmpPath = `${wx.env.USER_DATA_PATH}/gh_pv_wall_${Date.now()}.jpg`
    try {
      const data = fs.readFileSync(url, 'base64')
      fs.writeFileSync(tmpPath, data, 'base64')
      wx.saveImageToPhotosAlbum({
        filePath: tmpPath,
        success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
        fail: (err) => {
          console.error('[save wallpaper]', err)
          wx.showToast({ title: '保存失败', icon: 'none' })
        }
      })
    } catch (err) {
      console.error('[save wallpaper]', err)
      wx.showToast({ title: '保存失败', icon: 'none' })
    }
  },

  goBack() {
    util.safeBack()
  }
})
