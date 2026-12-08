// pages/redeem/index.js - 兑换码聚合页（第一批功能）
// 数据源：feedback 云函数 getRedeemCodes / addRedeemCode / removeRedeemCode
// 管理入口：服务端 checkAdmin 判定后显示，增删操作服务端二次校验 isAdmin
// 订阅推送：新码上线由服务端推送，本页负责发起订阅授权（wx.requestSubscribeMessage）
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')

Page({
  data: {
    // 任务28：全局状态 'loading' | 'error' | 'empty'，空值为正常展示
    status: 'loading',
    // 兑换码列表（按创建时间倒序，云端已排序）
    list: [],
    // 管理员模式（服务端 checkAdmin 判定，仅控制界面显隐）
    adminMode: false,
    showForm: false,
    form: { code: '', source: '', reward: '', expireText: '' },
    submitting: false,
    // 官方源手动同步状态（QQ频道 + 微博 → 资讯/兑换码/活动 三路分流）
    syncing: false
  },

  onLoad() {
    this.loadCodes()
    this.checkAdmin()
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
      wx.showModal({
        title: '暂未开启',
        content: '订阅模板未配置：需在小程序后台申请订阅消息模板，并填入 utils/config.js 的 SUBSCRIBE_TEMPLATES.redeem',
        showCancel: false,
        confirmColor: '#6951FF'
      })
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

  // ===== 管理员功能（界面显隐 + 服务端二次校验） =====

  // 静默查询是否管理员，决定管理入口显隐
  checkAdmin() {
    util.callCloud('feedback', { action: 'checkAdmin' }).then(res => {
      if (res && res.code === 0 && res.data) {
        this.setData({ adminMode: !!res.data.isAdmin })
      }
    }).catch(() => { /* 云不可用时隐藏管理入口即可 */ })
  },

  toggleForm() {
    this.setData({ showForm: !this.data.showForm })
  },

  // 管理员：立即同步官方源（wiki-sync 云函数 officialSync，
  // QQ频道 + 微博 → 资讯流 / 兑换码 / 活动日历，幂等去重）
  syncOfficial() {
    if (this.data.syncing) return
    this.setData({ syncing: true })
    wx.showLoading({ title: '同步中…', mask: true })
    util.callCloud('wiki-sync', { action: 'officialSync' }).then(res => {
      wx.hideLoading()
      this.setData({ syncing: false })
      if (res && res.code === 0) {
        const d = res.data || {}
        const n = (d.news && d.news.inserted) || 0
        const c = (d.redeemCodes && d.redeemCodes.inserted) || 0
        const a = (d.activities && d.activities.inserted) || 0
        wx.showToast({ title: '资讯+' + n + ' 兑换码+' + c + ' 活动+' + a, icon: 'none', duration: 2500 })
        this.loadCodes()
      } else {
        wx.showToast({ title: (res && res.msg) || '同步失败', icon: 'none' })
      }
    }).catch(() => {
      wx.hideLoading()
      this.setData({ syncing: false })
      wx.showToast({ title: '同步失败，请稍后重试（定时器30分钟内会自动同步）', icon: 'none', duration: 2500 })
    })
  },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field
    this.setData({ ['form.' + field]: e.detail.value })
  },

  // 新增兑换码（服务端校验 isAdmin + 字段合法性，成功后自动推送订阅消息）
  submitCode() {
    if (this.data.submitting) return
    const form = this.data.form
    const code = (form.code || '').trim()
    const reward = (form.reward || '').trim()
    if (!code) { wx.showToast({ title: '请填写码值', icon: 'none' }); return }
    if (!reward) { wx.showToast({ title: '请填写奖励内容', icon: 'none' }); return }
    // 过期时间可选；支持 'YYYY-MM-DD' 或 'YYYY-MM-DD HH:mm'
    let expireTime = 0
    const expireText = (form.expireText || '').trim()
    if (expireText) {
      const ts = this.parseDate(expireText)
      if (!ts) { wx.showToast({ title: '时间格式：2026-01-01 或 2026-01-01 10:00', icon: 'none' }); return }
      if (ts <= Date.now()) { wx.showToast({ title: '过期时间需晚于现在', icon: 'none' }); return }
      expireTime = ts
    }
    this.setData({ submitting: true })
    util.callCloud('feedback', {
      action: 'addRedeemCode',
      code: code,
      source: (form.source || '').trim(),
      reward: reward,
      expireTime: expireTime
    }).then(res => {
      this.setData({ submitting: false })
      if (res && res.code === 0) {
        wx.showToast({ title: '已添加', icon: 'success' })
        this.setData({ showForm: false, form: { code: '', source: '', reward: '', expireText: '' } })
        this.loadCodes()
      } else {
        wx.showToast({ title: (res && res.msg) || '添加失败', icon: 'none' })
      }
    }).catch((err) => {
      this.setData({ submitting: false })
      console.error('[redeem] 添加失败', err)
      wx.showToast({ title: '添加失败，请重试', icon: 'none' })
    })
  },

  // 删除兑换码（二次确认 + 服务端校验 isAdmin）
  removeCode(e) {
    const id = e.currentTarget.dataset.id
    const code = e.currentTarget.dataset.code
    if (!id) return
    wx.showModal({
      title: '删除兑换码',
      content: '确定删除 ' + (code || '该兑换码') + ' 吗？',
      confirmColor: '#6951FF',
      success: (res) => {
        if (!res.confirm) return
        util.callCloud('feedback', { action: 'removeRedeemCode', id: id }).then(r => {
          if (r && r.code === 0) {
            wx.showToast({ title: '已删除', icon: 'success' })
            this.loadCodes()
          } else {
            wx.showToast({ title: (r && r.msg) || '删除失败', icon: 'none' })
          }
        }).catch(() => wx.showToast({ title: '删除失败，请重试', icon: 'none' }))
      }
    })
  },

  // 'YYYY-MM-DD' / 'YYYY-MM-DD HH:mm' → 毫秒时间戳；非法返回 null
  parseDate(text) {
    const m = String(text).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2}))?$/)
    if (!m) return null
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0))
    return isNaN(d.getTime()) ? null : d.getTime()
  },

  goBack() {
    util.safeBack()
  }
})
