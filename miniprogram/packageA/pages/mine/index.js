// pages/mine/index.js - 我的
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')
const storage = require('../../../utils/storage.js')
const app = getApp()

Page({
  data: {
    userInfo: {},
    gameVersion: CONFIG.GAME_VERSION,
    spoilerEnabled: true,
    collectedCount: 0,
    totalCount: 0,
    progressPercent: 0,
    // 任务30：本地收藏列表
    favorites: [],
    favCount: 0,
    showFavorites: false,
    copyright: CONFIG.COPYRIGHT
  },

  onShow() {
    this.setData({
      userInfo: app.globalData.userInfo || {},
      gameVersion: app.globalData.gameVersion,
      spoilerEnabled: app.globalData.spoilerEnabled
    })
    this.loadProgress()
    // 任务30：每次进入刷新收藏列表（查询）
    this.loadFavorites()
  },

  // 任务30：查询本地收藏记录
  loadFavorites() {
    const favorites = storage.getFavorites().slice().reverse() // 最近收藏在前
    // 早期收藏记录里存的是包内图片路径（文件已迁云存储），统一改写成 fileID 避免 404
    favorites.forEach(function (f) {
      if (f && f.cover) f.cover = util.toCloudPath(f.cover)
    })
    this.setData({
      favorites: favorites,
      favCount: favorites.length
    })
  },

  loadProgress() {
    util.callCloud('collect-map', { action: 'getProgress' }).then(res => {
      if (res && res.code === 0 && res.data) {
        const collected = res.data.collectedCount || 0
        const total = res.data.totalCount || 0
        this.setData({
          collectedCount: collected,
          totalCount: total,
          progressPercent: total > 0 ? Math.round(collected / total * 100) : 0
        })
      }
    }).catch(() => {
      // 云函数未部署时显示0
      this.setData({ collectedCount: 0, totalCount: 0, progressPercent: 0 })
    })
  },

  toggleSpoiler(e) {
    const enabled = e.detail.value
    app.globalData.spoilerEnabled = enabled
    try {
      const cfg = wx.getStorageSync('user_config') || {}
      cfg.spoilerEnabled = enabled
      wx.setStorageSync('user_config', cfg)
    } catch (e) {}
    this.setData({ spoilerEnabled: enabled })
    wx.showToast({
      title: enabled ? '剧透保护已开启' : '剧透保护已关闭',
      icon: 'none'
    })
  },

  // 任务30：展开/收起收藏列表
  goFavorites() {
    this.setData({ showFavorites: !this.data.showFavorites })
  },

  // 任务30：取消收藏（列表内快捷移除）
  removeFavorite(e) {
    const type = e.currentTarget.dataset.type
    const id = e.currentTarget.dataset.id
    storage.removeFavorite(type, id)
    this.loadFavorites()
    wx.showToast({ title: '已取消收藏', icon: 'none' })
  },

  // 任务30：点击收藏项跳转对应详情
  goFavoriteItem(e) {
    const type = e.currentTarget.dataset.type
    const id = e.currentTarget.dataset.id
    let url = ''
    if (type === 'character') {
      url = '/packageA/pages/role-detail/index?id=' + id
    } else if (type === 'article') {
      url = '/packageA/pages/article/index?id=' + id
    }
    if (url) {
      util.navGuard('fav_' + id, () => wx.navigateTo({ url: url }))
    }
  },

  goFeedback() {
    util.navGuard('mine_feedback', () => wx.navigateTo({ url: '/packageA/pages/feedback/index' }))
  },

  goPV() {
    util.navGuard('mine_pv', () => wx.navigateTo({ url: '/packageA/pages/pv/index' }))
  },

  // 兑换码聚合页
  goRedeem() {
    util.navGuard('mine_redeem', () => wx.navigateTo({ url: '/packageA/pages/redeem/index' }))
  },

  // 活动日历
  goCalendar() {
    util.navGuard('mine_calendar', () => wx.navigateTo({ url: '/packageA/pages/calendar/index' }))
  },

  showAbout() {
    wx.showModal({
      title: '关于归环攻略组',
      content: '归环攻略组是玩家自发组建的非盈利攻略团队，所有素材版权归《归环》官方所有，仅用于玩家交流。',
      showCancel: false,
      confirmColor: '#6951FF'
    })
  },

  confirmDelete() {
    wx.showModal({
      title: '注销账号',
      content: '注销后将删除你的所有收藏、地图收集进度等数据，且无法恢复。确定继续吗？',
      confirmText: '确认注销',
      confirmColor: '#FF6B6B',
      success: (res) => {
        if (res.confirm) {
          this.doDelete()
        }
      }
    })
  },

  doDelete() {
    wx.showLoading({ title: '注销中...' })
    util.callCloud('user-delete', { action: 'delete' }).then(res => {
      wx.hideLoading()
      if (res && res.code === 0) {
        wx.showToast({ title: '账号已注销', icon: 'success' })
        app.globalData.openid = ''
        app.globalData.userInfo = null
        this.setData({ userInfo: {} })
      } else {
        wx.showToast({ title: (res && res.msg) || '注销失败', icon: 'none' })
      }
    }).catch(() => {
      wx.hideLoading()
      wx.showToast({ title: '注销失败，请稍后重试', icon: 'none' })
    })
  }
})
