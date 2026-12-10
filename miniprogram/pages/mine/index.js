// pages/mine/index.js - 我的（无登录，常用入口 + 收藏入口）
var util = require('../../utils/util.js')
var CONFIG = require('../../utils/config.js')
var storage = require('../../utils/storage.js')
var app = getApp()

Page({
  data: {
    favCount: 0,
    spoilerEnabled: true,
    // 液态玻璃底栏设置
    glassOn: false,
    level: 'mid',
    copyright: CONFIG.COPYRIGHT
  },

  onLoad() {
    this.refreshFavCount()
  },

  onShow() {
    this.setData({
      spoilerEnabled: app.globalData.spoilerEnabled,
      glassOn: storage.getGlassTabbar(),
      level: storage.getGlassLevel()
    })
    // 从详情页/收藏页返回时刷新数量
    this.refreshFavCount()
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(4)
    }
  },

  onPullDownRefresh() {
    this.refreshFavCount()
    setTimeout(function () { wx.stopPullDownRefresh() }, 500)
  },

  // 刷新收藏数量
  refreshFavCount() {
    this.setData({ favCount: storage.favoriteCount() })
  },

  // ===== 跳转 =====

  // 我的收藏 → 二级页面
  goFavorites() {
    util.navGuard('mine_favorites', function () {
      wx.navigateTo({ url: '/packageA/pages/favorites/index' })
    })
  },

  goFeedback() {
    util.navGuard('mine_feedback', function () { wx.navigateTo({ url: '/packageA/pages/feedback/index' }) })
  },

  goPV() {
    util.navGuard('mine_pv', function () { wx.navigateTo({ url: '/packageA/pages/pv/index' }) })
  },

  goRedeem() {
    util.navGuard('mine_redeem', function () { wx.navigateTo({ url: '/packageA/pages/redeem/index' }) })
  },

  goCalendar() {
    util.navGuard('mine_calendar', function () { wx.navigateTo({ url: '/packageA/pages/calendar/index' }) })
  },

  // 用户服务协议 / 隐私政策
  goTerms() {
    util.navGuard('mine_terms', function () { wx.navigateTo({ url: '/pages/agreement/terms/index' }) })
  },

  goPrivacy() {
    util.navGuard('mine_privacy', function () { wx.navigateTo({ url: '/pages/agreement/privacy/index' }) })
  },

  // ===== 设置 =====

  toggleSpoiler(e) {
    var enabled = e.detail.value
    app.globalData.spoilerEnabled = enabled
    try {
      var cfg = wx.getStorageSync('user_config') || {}
      cfg.spoilerEnabled = enabled
      wx.setStorageSync('user_config', cfg)
    } catch (err) {
      // 存储失败静默降级
    }
    this.setData({ spoilerEnabled: enabled })
    wx.showToast({
      title: enabled ? '剧透保护已开启' : '剧透保护已关闭',
      icon: 'none'
    })
  },

  // ===== 液态玻璃底栏设置 =====
  onToggleGlass(e) {
    var on = e.detail.value
    storage.setGlassTabbar(on)
    this.setData({ glassOn: on })
    this.refreshTabBarSettings()
  },

  onSelectLevel(e) {
    var lv = e.currentTarget.dataset.level
    if (!lv) return
    storage.setGlassLevel(lv)
    this.setData({ level: lv })
    this.refreshTabBarSettings()
  },

  refreshTabBarSettings() {
    try {
      var tabBar = this.getTabBar()
      if (tabBar && typeof tabBar.refreshSettings === 'function') {
        tabBar.refreshSettings()
      }
    } catch (e) {}
  },

  showAbout() {
    var that = this
    wx.showModal({
      title: '关于归环攻略组',
      content: '归环攻略组是玩家自发组建的非盈利攻略团队，所有素材版权归《归环》官方所有，仅用于玩家交流。\n联系我们：3039220593@qq.com',
      cancelText: '查看协议',
      confirmText: '知道了',
      confirmColor: '#6951FF',
      success: function (res) {
        if (res.cancel) {
          // 「关于我们」提供协议跳转入口
          wx.showActionSheet({
            itemList: ['用户服务协议', '隐私政策'],
            itemColor: '#6951FF',
            success: function (r) {
              if (r.tapIndex === 0) {
                that.goTerms()
              } else if (r.tapIndex === 1) {
                that.goPrivacy()
              }
            }
          })
        }
      }
    })
  },

  // 管理员开通入口已下线：名单统一由网页运营后台「管理员」页维护
})
