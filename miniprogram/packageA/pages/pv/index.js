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
      this.setData({
        pvList: this.formatData(MOCK.pvs || []),
        wallpaperList: MOCK.wallpapers || [],
        status: ''
      })
    }
    util.callCloud('login', { action: 'getPVs' }).then(res => {
      if (res && res.code === 0 && res.data) {
        const data = res.data
        const pvs = Array.isArray(data) ? data : (data.pvs || [])
        const wallpapers = Array.isArray(data) ? (MOCK.wallpapers || []) : (data.wallpapers || MOCK.wallpapers || [])
        this.setData({
          pvList: this.formatData(pvs),
          wallpaperList: wallpapers,
          status: ''
        })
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
    return (list || []).map(p => ({
      ...p,
      timeText: p.publishTime ? util.formatDate(p.publishTime, 'YYYY-MM-DD') : ''
    }))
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
  previewWallpaper(e) {
    const index = e.currentTarget.dataset.index
    const urls = this.data.wallpaperList.map(w => w.cover)
    wx.previewImage({ current: urls[index], urls })
    util.track('wallpaper_preview', { index })
  },

  // 保存壁纸到相册
  saveWallpaper(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    util.track('wallpaper_save', { source: 'pv_zone' })
    wx.getSetting({
      success: (res) => {
        if (!res.authSetting['scope.writePhotosAlbum']) {
          wx.authorize({
            scope: 'scope.writePhotosAlbum',
            success: () => this.doSaveWallpaper(url),
            fail: () => this.openAuthTip()
          })
        } else {
          this.doSaveWallpaper(url)
        }
      }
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
