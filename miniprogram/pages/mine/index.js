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

  // ===== 隐藏管理员入口：连续点击「归环攻略组」4 次唤起密码验证 =====

  onBrandTap() {
    var now = Date.now()
    // 两次点击间隔超过 1.5 秒则重新计数（防止误触）
    if (!this._brandTapLast || now - this._brandTapLast > 1500) {
      this._brandTapCount = 0
    }
    this._brandTapLast = now
    this._brandTapCount = (this._brandTapCount || 0) + 1
    if (this._brandTapCount >= 4) {
      this._brandTapCount = 0
      this._brandTapLast = 0
      this.adminLogin()
    }
  },

  // 管理员密码验证：输入管理密码 → 云端验证通过后登记为管理员
  adminLogin() {
    wx.showModal({
      title: '管理员验证',
      editable: true,
      placeholderText: '请输入管理密码',
      confirmText: '验证',
      confirmColor: '#6951FF',
      success: function (r) {
        if (!r.confirm) return
        var pwd = (r.content || '').trim()
        if (!pwd) {
          wx.showToast({ title: '请输入密码', icon: 'none' })
          return
        }
        wx.showLoading({ title: '验证中', mask: true })
        util.callCloud('feedback', { action: 'verifyAdminPwd', pwd: pwd }).then(function (res) {
          wx.hideLoading()
          if (res && res.code === 0) {
            wx.showToast({ title: '已开通管理员权限', icon: 'success' })
          } else {
            wx.showToast({ title: (res && res.msg) || '验证失败', icon: 'none' })
          }
        }).catch(function () {
          wx.hideLoading()
          wx.showToast({ title: '网络异常，请重试', icon: 'none' })
        })
      }
    })
  }
})
