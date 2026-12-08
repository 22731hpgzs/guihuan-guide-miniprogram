// pages/index/index.js - 首页
const util = require('../../utils/util.js')
const CONFIG = require('../../utils/config.js')
const MOCK = require('../../utils/mock.js')
const storage = require('../../utils/storage.js')

Page({
  data: {
    upPool: [],
    currentUpIndex: 0,
    currentUp: null,
    hotNews: [],
    recruit: null,
    heroAnim: true,
    homeSection: CONFIG.HOME_SECTION,
    copyright: CONFIG.COPYRIGHT,
    // 自定义导航栏状态栏高度（px），onLoad 时动态读取
    statusBarH: 20,
    // 任务28：主视觉区全局状态 'loading' | 'error'，空值为正常展示
    status: 'loading',
    // 顶部活动横幅：最近一个进行中/即将开始的活动，无活动时为 null（wxml 显示占位）
    activityBanner: null
  },

  onLoad() {
    this.initStatusBar()
    this._lastLoadAt = Date.now() // onShow 重校验基准（首次 onShow 紧随 onLoad，不会重复加载）
    this.loadData()
    this.loadActivityBanner()
  },

  // 图片加载失败 → 占位图（data-patch 为 setData 路径）
  onImgError(e) {
    var patch = e.currentTarget.dataset.patch
    if (!patch) return
    if (!this._imgErrSet) this._imgErrSet = {}
    if (this._imgErrSet[patch]) return
    this._imgErrSet[patch] = true
    var data = {}
    data[patch] = '/images/bg/empty-art.png'
    this.setData(data)
  },


  // 支持分享给好友（游客免登录，接收方直接浏览）
  onShareAppMessage() {
    return {
      title: "归环攻略组 · 最全攻略一网打尽",
      path: "/pages/index/index"
    }
  },
  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(0)
    }
    // 回到首页时用缓存数据重算横幅倒计时（不发起云请求）
    if (this._activityList) this.applyActivityBanner(this._activityList)
    // 首页是 tab 页，onLoad 整个小程序会话只执行一次：
    // 小程序切后台后从微信"最近使用"/外部重新进入时，首页会一直展示旧数据，
    // 与点进去的活动日历页（每次进入都拉最新）不一致——距上次加载超 10 分钟时静默刷新
    if (this._lastLoadAt && Date.now() - this._lastLoadAt > 10 * 60 * 1000) {
      this._lastLoadAt = Date.now()
      this.loadData(true)
      this.loadActivityBanner()
    }
  },

  // 自定义导航栏：动态读取状态栏高度（官方推荐做法，兼容刘海屏与部分 env() 不可靠的安卓机型）
  // app.js 的 onLaunch 先于页面 onLoad 执行，systemInfo 已就绪
  initStatusBar() {
    try {
      let h = 0
      const app = getApp()
      if (app.globalData.systemInfo && app.globalData.systemInfo.statusBarHeight) {
        h = app.globalData.systemInfo.statusBarHeight
      } else if (wx.getWindowInfo) {
        h = wx.getWindowInfo().statusBarHeight || 0
      }
      if (h && h !== this.data.statusBarH) {
        this.setData({ statusBarH: h })
      }
    } catch (e) {}
  },

  // 应用配置中的主视觉手动覆盖（config.js -> HOME_SECTION）
  applyHeroOverride(char) {
    if (!char) return char
    const cfg = CONFIG.HOME_SECTION
    if (!cfg || !cfg.heroCover) return char
    return Object.assign({}, char, {
      cover: cfg.heroCover,
      name: cfg.heroName || char.name,
      nameEn: cfg.heroNameEn || char.nameEn,
      desc: cfg.heroDesc || char.desc,
      element: cfg.heroElement || char.element,
      position: cfg.heroPosition || char.position,
      spiritName: cfg.heroSpirit || char.spiritName
    })
  },

  // silent=true 静默刷新（onShow 后台重进）：不闪加载骨架屏，数据回来后原地更新
  loadData(silent) {
    if (!silent) this.setData({ status: 'loading' })
    util.callCloud('login', { action: 'getHomeData' }).then(res => {
      if (res && res.code === 0 && res.data) {
        this.applyData(res.data)
      } else {
        this.applyData(MOCK)
      }
    }).catch((err) => {
      // 任务28：真实网络异常且无兜底数据 → 主视觉区展示网络异常态（含重试按钮）
      if (util.isNetworkError(err) && this.data.upPool.length === 0) {
        this.setData({ status: 'error' })
        return
      }
      this.applyData(MOCK)
    })
  },

  // 任务28：网络异常 → 点击重试重新发起请求
  onStatusRetry() {
    this.loadData()
  },

  // ===== 顶部活动日历横幅 =====
  // SWR：缓存仅用于秒开首屏，始终后台拉最新（与活动日历页同一策略，保证两端数据一致）。
  // 原逻辑"缓存新鲜直接 return 不请求"导致首页横幅与日历页在云端更新后不一致。
  // 失败静默降级（横幅非核心数据，不阻塞首页、不弹错误态）
  loadActivityBanner() {
    const cache = storage.getActivityCache()
    if (cache) this.applyActivityBanner(cache.list)
    util.callCloud('feedback', { action: 'getActivities' }).then(res => {
      if (res && res.code === 0 && Array.isArray(res.data)) {
        storage.setActivityCache(res.data)
        this.applyActivityBanner(res.data)
      }
    }).catch(() => {})
  },

  // 从活动列表中挑选横幅展示项：优先「进行中」（最早结束的），
  // 否则「即将开始」（最近开始的）；都无则展示最近结束的活动（灰标回看），
  // 一个活动都没有才显示"暂无活动安排"占位
  applyActivityBanner(list) {
    // 云端无数据/拉取失败时回退本地官方活动快照（云端有数据时始终优先云端）
    this._activityList = (list && list.length) ? list : MOCK.activities
    const now = Date.now()
    const valid = this._activityList.filter(a => a && a.startTime && a.endTime && a.endTime > now)
    let target = null
    const ongoing = valid.filter(a => a.startTime <= now).sort((a, b) => a.endTime - b.endTime)
    if (ongoing.length) {
      target = { a: ongoing[0], status: 'ongoing' }
    } else {
      const upcoming = valid.sort((a, b) => a.startTime - b.startTime)
      if (upcoming.length) target = { a: upcoming[0], status: 'upcoming' }
    }
    // 无进行中/即将开始：回退展示最近结束的活动（同步过来的历史活动也有露出位）
    if (!target) {
      const ended = this._activityList
        .filter(a => a && a.endTime && a.endTime <= now)
        .sort((a, b) => b.endTime - a.endTime)
      if (ended.length) target = { a: ended[0], status: 'ended' }
    }
    if (!target) {
      if (this.data.activityBanner) this.setData({ activityBanner: null })
      return
    }
    const diff = target.status === 'ongoing' ? (target.a.endTime - now) : (target.a.startTime - now)
    this.setData({
      activityBanner: {
        name: target.a.title || '最新活动',
        statusClass: target.status,
        statusText: target.status === 'ongoing' ? '进行中' : (target.status === 'upcoming' ? '即将开始' : '已结束'),
        countdownText: target.status === 'ended'
          ? this.formatBannerEndedAt(target.a.endTime)
          : this.formatBannerCountdown(diff, target.status)
      }
    })
  },

  // 已结束活动的横幅副文案：'已于 08-03 结束'
  formatBannerEndedAt(endTime) {
    const d = new Date(Number(endTime))
    const p = n => (n < 10 ? '0' + n : '' + n)
    return '已于 ' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' 结束'
  },

  // 横幅倒计时文案（静态计算，onShow 时重算）
  formatBannerCountdown(diff, status) {
    if (diff <= 0) return status === 'ongoing' ? '即将结束' : '即将开始'
    const days = Math.floor(diff / (24 * 3600 * 1000))
    const hours = Math.floor(diff % (24 * 3600 * 1000) / (3600 * 1000))
    const mins = Math.floor(diff % (3600 * 1000) / (60 * 1000))
    let text = ''
    if (days > 0) text = days + '天' + hours + '小时'
    else if (hours > 0) text = hours + '小时' + mins + '分'
    else text = mins + '分钟'
    return status === 'ongoing' ? ('剩余 ' + text) : (text + '后开始')
  },

  applyData(data) {
    // 云端集合为空（未灌数据）时 upPool 为空数组（truthy），必须用 length 判断才能回退本地 MOCK，
    // 否则主视觉区与角色头像列表全部空白（首页图片不显示的根因之一）
    const upPool = (data.upPool && data.upPool.length) ? data.upPool : MOCK.upPool
    let hotNews = (data.hotNews && data.hotNews.length) ? data.hotNews : MOCK.hotNews
    // 提取招募公告作为顶部横幅，从资讯列表中移除避免重复展示
    let recruit = null
    hotNews = hotNews.filter(function (n) {
      if (n._id === 'n0_recruit' || n.tag === '招募公告') { recruit = n; return false }
      return true
    })
    // 招募公告为本地置顶条目（云端 news 集合不含它）：云端数据整体替换列表后
    // 会导致招募横幅消失，这里固定回退本地条目，保证横幅常驻
    if (!recruit) {
      const localRecruit = MOCK.hotNews.find(function (n) {
        return n._id === 'n0_recruit' || n.tag === '招募公告'
      })
      if (localRecruit) recruit = localRecruit
    }
    // 官方动态暂不上首页：过滤自动同步（autoSync）与烘焙（target=copy）的官方动态条目，
    // 资讯列表暂时只保留人工维护内容；后续要放开时删除这段过滤即可
    hotNews = hotNews.filter(function (n) {
      return !(n.autoSync === true || n.target === 'copy')
    })
    // 云端资讯全为官方动态（过滤后为空）时回退本地人工内容，保证板块不空白
    if (!hotNews.length) {
      hotNews = MOCK.hotNews.filter(function (n) {
        return !(n._id === 'n0_recruit' || n.tag === '招募公告') && n.target !== 'copy'
      })
    }
    this.setData({
      upPool: upPool,
      currentUp: this.applyHeroOverride(upPool[0] || null),
      currentUpIndex: 0,
      heroAnim: true,
      recruit: recruit,
      hotNews: hotNews,
      status: ''
    })
  },

  // 切换展示角色（带重播动画，清除旧定时器防连点错乱）
  switchUp(e) {
    const index = e.currentTarget.dataset.index
    if (index === this.data.currentUpIndex) return
    if (this._switchTimer) clearTimeout(this._switchTimer)
    this.setData({ heroAnim: false })
    this._switchTimer = setTimeout(() => {
      this._switchTimer = null
      this.setData({
        currentUpIndex: index,
        currentUp: this.applyHeroOverride(this.data.upPool[index]),
        heroAnim: true
      })
    }, 120)
  },

  // 官方热点资讯点击
  goHotNews(e) {
    const item = e.currentTarget.dataset.item
    if (!item) return
    if (item.target === 'pv') {
      util.navGuard('hotnews_pv', () => wx.navigateTo({ url: '/packageA/pages/pv/index' }))
    } else if (item.target === 'copy') {
      // 官方动态：复制原文链接（无链接时复制摘要）
      const text = item.officialUrl || item.summary || ''
      if (text) {
        wx.setClipboardData({
          data: text,
          success: () => wx.showToast({ title: '原文链接已复制', icon: 'none' })
        })
      } else {
        wx.showToast({ title: '更多情报即将公开', icon: 'none' })
      }
    } else {
      wx.showToast({ title: '更多情报即将公开', icon: 'none' })
    }
  },

  goRoleDetail(e) {
    const id = e.currentTarget.dataset.id || (this.data.currentUp && this.data.currentUp._id)
    if (!id) return
    util.navGuard('up_' + id, () => wx.navigateTo({ url: '/packageA/pages/role-detail/index?id=' + id }))
  },

  // 角色操作：养成指南/角色攻略（跳攻略页）/ 动画短片
  goRoleAction(e) {
    const action = e.currentTarget.dataset.action
    if (action === 'guide' || action === 'show') {
      wx.switchTab({ url: '/pages/guide/index' })
      return
    }
    const map = {
      mv: '动画短片'
    }
    wx.showToast({
      title: map[action] + ' 即将上线',
      icon: 'none',
      duration: 1500
    })
  },

  goMap() {
    wx.showToast({ title: '互动地图维护中，暂未开放', icon: 'none' })
  },

  goTab(e) {
    const tab = e.currentTarget.dataset.tab
    wx.switchTab({ url: '/pages/' + tab + '/index' })
  },

  goPV() {
    util.navGuard('pv_home', () => wx.navigateTo({ url: '/packageA/pages/pv/index' }))
  },

  goFeedback() {
    util.navGuard('feedback_home', () => wx.navigateTo({ url: '/packageA/pages/feedback/index' }))
  },

  // 兑换码聚合页
  goRedeem() {
    util.navGuard('redeem_home', () => wx.navigateTo({ url: '/packageA/pages/redeem/index' }))
  },

  // 活动日历
  goCalendar() {
    util.navGuard('calendar_home', () => wx.navigateTo({ url: '/packageA/pages/calendar/index' }))
  },

  // 招募横幅：复制QQ群号
  // 注意：官方文档明确 wx.setClipboardData 成功后系统会自动弹出「内容已复制」提示（1.5s），
  // 不要再手动 showToast，否则两个提示会互相覆盖
  goRecruit() {
    wx.setClipboardData({ data: '1106443778' })
  },

  onPullDownRefresh() {
    this.loadData()
    this.loadActivityBanner()
    setTimeout(() => wx.stopPullDownRefresh(), 1000)
  }
})
