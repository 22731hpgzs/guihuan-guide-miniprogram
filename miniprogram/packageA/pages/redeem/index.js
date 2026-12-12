// pages/redeem/index.js - 兑换码聚合页（面向玩家的公开只读）
// 数据源：feedback 云函数 getRedeemCodes
// 兑换码/活动的增删改、官方源手动同步已统一迁移到网页运营后台，本页不再提供管理入口
// 订阅推送：新码上线由服务端推送，本页负责发起订阅授权（wx.requestSubscribeMessage）
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')

Page({
  data: {
    // 任务28：全局状态 'loading' | 'error' | 'empty'，空值为正常展示
    status: 'loading',
    // 兑换码列表（按创建时间倒序，云端已排序）
    list: [],
    // 管理功能已迁移到网页运营后台，本页只保留面向玩家的只读列表
    // 订阅模板未配置时隐藏「上新提醒」入口：避免把开发占位提示暴露给玩家/审核员，
    // 也避免留下一个点了没有实际功能的按钮。填入模板 ID 后入口自动出现。
    subscribeReady: !!((CONFIG.SUBSCRIBE_TEMPLATES || {}).redeem)
  },

  onLoad() {
    this.loadCodes()
  },

  // ===== 数据加载 =====

  loadCodes() {
    this.setData({ status: 'loading' })
    util.callCloud('feedback', { action: 'getRedeemCodes' }).then(res => {
      if (res && res.code === 0 && Array.isArray(res.data)) {
        const list = res.data.map(item => this.decorate(item))
        this.setData({ list: list, status: list.length > 0 ? '' : 'empty' })
      } else {
        this.setData({ status: 'empty' })
      }
    }).catch(err => {
      // 真实网络异常 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err)) {
        this.setData({ status: 'error' })
        return
      }
      // 云未初始化（开发环境预期）→ 空态降级
      this.setData({ status: 'empty' })
    })
  },

  // 任务28：网络异常重试
  onStatusRetry() {
    this.loadCodes()
  },

  // 装饰列表项：本地时间兜底重算过期状态 + 格式化时间文案
  decorate(item) {
    const now = Date.now()
    const expireTime = Number(item.expireTime) || 0
    const expired = item.expired || (expireTime > 0 && expireTime <= now)
    return {
      ...item,
      expired: !!expired,
      expireText: expireTime > 0 ? util.formatDate(expireTime, 'YYYY-MM-DD HH:mm') + ' 过期' : '长期有效'
    }
  },

  // ===== 用户操作 =====

  // 一键复制码值
  copyCode(e) {
    const code = e.currentTarget.dataset.code
    if (!code) return
    util.track('redeem_copy', {})
    wx.setClipboardData({
      data: code,
      success: () => wx.showToast({ title: '已复制', icon: 'success' })
    })
  },

  // 订阅「上新提醒」：授权一次，服务端可推送一条订阅消息
  subscribeNew() {
    const tmplId = (CONFIG.SUBSCRIBE_TEMPLATES || {}).redeem
    if (!tmplId) {
      // 正常路径下入口已隐藏；这里只作防御性兜底，且只给玩家看得到的人话，
      // 不再暴露 utils/config.js / SUBSCRIBE_TEMPLATES 等开发内部信息
      wx.showToast({ title: '上新提醒暂未开放', icon: 'none' })
      return
    }
    util.track('redeem_subscribe', {})
    wx.requestSubscribeMessage({
      tmplIds: [tmplId],
      success: (res) => {
        const result = res[tmplId]
        // 授权结果上报服务端记录（accept 才会收到推送）
        this.saveAuth(result === 'accept' ? 'accept' : 'reject')
        if (result === 'accept') {
          wx.showToast({ title: '订阅成功', icon: 'success' })
        } else {
          wx.showToast({ title: '未开启提醒', icon: 'none' })
        }
      },
      fail: (err) => {
        console.error('[redeem] 订阅授权失败', err)
        wx.showToast({ title: '订阅失败，请重试', icon: 'none' })
      }
    })
  },

  // 授权结果落库（失败静默：本地体验不受影响）
  saveAuth(result) {
    util.callCloud('feedback', { action: 'saveSubscribeAuth', template: 'redeem', result: result })
      .catch(() => {})
  },

  // 兑换码增删、官方源手动同步等管理功能已迁移到网页运营后台

  goBack() {
    util.safeBack()
  }
})
