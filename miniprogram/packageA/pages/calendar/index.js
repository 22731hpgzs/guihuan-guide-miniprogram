// pages/calendar/index.js - 活动日历（第二批功能）
// 数据源：feedback 云函数 getActivities
// 缓存策略（SWR，修复"进入页面显示旧数据"）：storage.js 活动缓存（TTL 10 分钟）
//   仅用于秒开首屏——有缓存先渲染，无论新鲜与否都后台拉最新，云端更新后重进页面即可见；
//   onShow 距上次拉取超过 TTL（小程序切后台/从外部重进，onLoad 不再触发）也会后台刷新；
//   手动点击刷新按钮强制清除缓存重新拉取
// 倒计时：进行中/未开始的活动每 30 秒重算一次，onHide/onUnload 清理定时器
const util = require('../../../utils/util.js')
const storage = require('../../../utils/storage.js')
const CONFIG = require('../../../utils/config.js')
const MOCK = require('../../../utils/mock.js')

// 周一为首列（中文日历习惯）
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

Page({
  data: {
    // 任务28：全局状态 'loading' | 'error' | 'empty'，空值为正常展示
    status: 'loading',
    year: 2026,
    month: 1,
    monthText: '',
    weekLabels: WEEK_LABELS,
    // 月历网格：[[{day,isToday,dots:[]}|null,...7]|...]，dots 值 'ongoing'|'upcoming'
    weeks: [],
    // 当前月相关活动（已装饰 status/countdownText，按开始时间正序）
    activities: [],
    // 选中的日期（0 = 未选择，展示整月；>0 = 仅展示该天条目）
    // 进入页面默认选中"今天"，直接展示当天安排，避免一进来就倒出整月全部日程
    selectedDay: 0,
    refreshing: false
  },

  onLoad() {
    const now = new Date()
    this.setData({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      // 默认选中今天：进入页面即按天过滤，只展示当天日程（与点击日期行为一致）
      selectedDay: now.getDate()
    })
    this._lastFetchAt = Date.now() // onShow 重校验基准（首次 onShow 紧随 onLoad，不会重复拉取）
    this.loadActivities(true)
    this.loadNews()
  },

  onShow() {
    // 回到页面恢复倒计时刷新
    this.startCountdown()
    // 小程序切后台后从微信"最近使用"/外部重新进入：页面实例未销毁，onLoad 不再触发，
    // 距上次拉取超过缓存 TTL 时后台刷新，避免一直展示离开前的旧数据
    if (this._lastFetchAt && Date.now() - this._lastFetchAt > 10 * 60 * 1000) {
      this._lastFetchAt = Date.now()
      this.fetchLatest()
      this.loadNews()
    }
  },

  onHide() {
    this.stopCountdown()
  },

  onUnload() {
    this.stopCountdown()
  },

  // ===== 数据加载（缓存优先） =====

  loadActivities(useCache) {
    const cache = useCache ? storage.getActivityCache() : null
    // SWR：缓存仅用于秒开首屏（有则先渲染）；无论新鲜与否都后台拉最新。
    // 原逻辑"缓存新鲜则不请求"导致云端刚更新（如跑完 wiki-sync）后进入页面仍看到旧数据
    if (cache && cache.list.length) this.applyList(cache.list)
    this.fetchLatest()
  },

  fetchLatest() {
    if (this._fetching) return
    this._fetching = true
    if (!this.data.activities.length) this.setData({ status: 'loading' })
    util.callCloud('feedback', { action: 'getActivities' }).then(res => {
      this._fetching = false
      if (res && res.code === 0 && Array.isArray(res.data)) {
        // 云端有数据：缓存并渲染（空列表不缓存，避免空数据挡住拉新）
        if (res.data.length) {
          storage.setActivityCache(res.data)
          this.applyList(res.data)
        } else {
          // 云端为空（同步尚未跑通）：回退本地官方活动快照，不写入缓存
          this.applyList(MOCK.activities)
        }
      } else {
        this.applyFallback()
      }
    }).catch(err => {
      this._fetching = false
      // 真实网络异常且无数据 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err) && !this.data.activities.length) {
        this.setData({ status: 'error' })
        return
      }
      this.applyFallback()
    })
  },

  // ===== 官方动态资讯（任务扩展：资讯并入日历） =====

  // 加载官方动态资讯，转为日历事件合并展示
  // 数据源：login 云函数 getNews（云端 news 集合），回退 MOCK.hotNews
  // pageSize 100：云端按 publishTime 倒序返回，拉满历史公告避免老条目被截断
  loadNews() {
    util.callCloud('login', { action: 'getNews', pageSize: 100 }).then(res => {
      var news = (res && res.code === 0 && Array.isArray(res.data) && res.data.length) ? res.data : MOCK.hotNews
      this._newsList = this.convertNews(news)
      this.mergeAndRefresh()
    }).catch(() => {
      // 云端不可用时用本地 MOCK 兜底
      this._newsList = this.convertNews(MOCK.hotNews)
      this.mergeAndRefresh()
    })
  },

  // 资讯条目 → 日历事件格式（当天 00:00 ~ 23:59:59 单日事件）
  // 日期可信规则（修复"点某天列出所有公告"）：
  //   1) 优先解析 date 字符串——云端存的是真实日期（'2026.08.21' / '2026.03.30~04.14' 取起始日）；
  //   2) date 解析不到时，仅官方源自动同步条目（autoSync=true，publishTime=真实发帖时间）才回退时间戳；
  //   3) 其余无可靠日期的条目（如 bwiki 无日期文章，其 publishTime 是首次同步时间）
  //      不进日历——否则会全部堆在同步当天，选中该天时看起来像"筛选失效"
  convertNews(newsItems) {
    var self = this
    return (newsItems || [])
      .filter(function(n) { return n.tag !== '招募公告' }) // 招募公告不进日历
      .map(function(n) {
        var range = self.dateStrToRange(n.date)
        if (!range && n.autoSync === true) {
          range = self.timestampToRange(n.publishTime)
        }
        if (!range) return null
        return {
          _id: n._id,
          title: n.title,
          startTime: range.start,
          endTime: range.end,
          desc: n.summary || '',
          status: 'published',
          type: 'news',
          tag: n.tag || '官方动态',
          source: n.source || '',
          officialUrl: n.officialUrl || '',
          target: n.target || 'toast',
          targetId: n.targetId || '',
          cover: n.cover || ''
        }
      })
      .filter(function(n) { return n !== null })
  },

  // 日期字符串 → 当天时间范围 { start, end }；解析不到返回 null
  // 正则解析，兼容 '2026.08.21'、'2026-08-21'、'2026年8月21日'、'2026.03.30~04.14'（取起始日）
  dateStrToRange(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return null
    var m = /(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})/.exec(dateStr)
    if (!m) return null
    return this.dayRange(+m[1], +m[2], +m[3])
  },

  // 时间戳 → 当天时间范围 { start, end }；无效返回 null
  timestampToRange(publishTime) {
    if (!publishTime) return null
    var ts = typeof publishTime === 'number' ? publishTime : new Date(publishTime).getTime()
    if (!ts || isNaN(ts)) return null
    var dt = new Date(ts)
    return this.dayRange(dt.getFullYear(), dt.getMonth() + 1, dt.getDate())
  },

  // 年月日 → 当天 00:00 ~ 23:59:59.999 时间范围
  dayRange(y, m, d) {
    return {
      start: new Date(y, m - 1, d, 0, 0, 0).getTime(),
      end: new Date(y, m - 1, d, 23, 59, 59).getTime() + 999
    }
  },

  // 云端不可用/无数据时的本地兜底：展示 mock.js 中烘焙的真实官方活动快照
  applyFallback() {
    // 检查 _activities（仅活动数据），而非 data.activities（含资讯的合并列表）
    if (this._activities && this._activities.length) {
      this.setData({ status: '' })
      return
    }
    this.applyList(MOCK.activities)
  },

  // 手动刷新（强制清缓存重新拉取）
  refresh() {
    if (this.data.refreshing) return
    this.setData({ refreshing: true })
    this._lastFetchAt = Date.now()
    storage.clearActivityCache()
    this.fetchLatest()
    this.loadNews()
    // refreshing 仅做视觉反馈，2 秒后复位
    setTimeout(() => this.setData({ refreshing: false }), 2000)
  },

  // 任务28：网络异常重试
  onStatusRetry() {
    this.fetchLatest()
  },

  // 应用活动数据：保存活动列表 → 合并资讯 → 重建月历与当月列表
  applyList(list) {
    this._activities = list || []
    this._all = (this._activities || []).concat(this._newsList || [])
    this.refreshView()
    this.setData({ status: this._all.length > 0 ? '' : 'empty' })
  },

  // 资讯加载完成后合并并刷新视图
  mergeAndRefresh() {
    this._all = (this._activities || []).concat(this._newsList || [])
    this.refreshView()
    this.setData({ status: this._all.length > 0 ? '' : 'empty' })
  },

  // ===== 月历与列表渲染 =====

  refreshView() {
    const { year, month } = this.data
    this.setData({
      monthText: year + '年' + month + '月',
      weeks: this.buildWeeks(year, month),
      activities: this.monthActivities(year, month)
    })
    this.updateCountdowns()
  },

  // 构建月历网格（周一为首列，空位补 null）
  buildWeeks(year, month, all) {
    const list = all || this._all || []
    const firstDay = new Date(year, month - 1, 1)
    const daysInMonth = new Date(year, month, 0).getDate()
    const offset = (firstDay.getDay() + 6) % 7
    const now = Date.now()
    const today = new Date()
    const todayStr = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate()

    const cells = []
    for (let i = 0; i < offset; i++) cells.push(null)
    for (let d = 1; d <= daysInMonth; d++) {
      const dayStart = new Date(year, month - 1, d, 0, 0, 0).getTime()
      const dayEnd = dayStart + 24 * 3600 * 1000 - 1
      // 与当天有时间交集的活动（按当前时刻判定圆点颜色）
      const dayActs = list.filter(a => a.startTime <= dayEnd && a.endTime > dayStart)
      cells.push({
        day: d,
        isToday: (year + '-' + month + '-' + d) === todayStr,
        selected: this.data.selectedDay === d,
        dots: dayActs.slice(0, 3).map(a => {
          if (a.type === 'news') return 'news'
          return (now >= a.startTime && now < a.endTime) ? 'ongoing' : 'upcoming'
        }),
        hasMore: dayActs.length > 3
      })
    }
    while (cells.length % 7 !== 0) cells.push(null)

    const weeks = []
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
    return weeks
  },

  // 当月相关活动（与当月有时间交集，按开始时间正序）+ 状态装饰
  // selectedDay > 0 时仅保留与该天有时间交集的条目（点击日期查看当天安排）
  monthActivities(year, month) {
    const monthStart = new Date(year, month - 1, 1).getTime()
    const monthEnd = new Date(year, month, 0, 23, 59, 59).getTime() + 999
    const day = this.data.selectedDay
    let dayStart = 0, dayEnd = 0
    if (day > 0) {
      dayStart = new Date(year, month - 1, day, 0, 0, 0).getTime()
      dayEnd = dayStart + 24 * 3600 * 1000 - 1
    }
    const list = (this._all || [])
      .filter(a => {
        if (a.startTime > monthEnd || a.endTime <= monthStart) return false
        if (day > 0) return a.startTime <= dayEnd && a.endTime > dayStart
        return true
      })
      .sort((a, b) => a.startTime - b.startTime)
    return list.map(a => this.decorateActivity(a))
  },

  // 状态装饰：未开始/进行中/已结束 + 倒计时文案
  decorateActivity(a) {
    const now = Date.now()
    // 资讯类：不显示倒计时，展示标签与来源
    if (a.type === 'news') {
      let newsStatus = 'ended'
      if (now >= a.startTime && now < a.endTime) newsStatus = 'ongoing'
      else if (now < a.startTime) newsStatus = 'upcoming'
      return {
        ...a,
        status: newsStatus,
        statusText: a.tag || '官方动态',
        timeText: util.formatDate(a.startTime, 'MM-DD'),
        countdownText: '',
        isNews: true,
        sourceText: a.source || ''
      }
    }
    // 活动类：原有逻辑
    let status = 'upcoming'
    if (now >= a.startTime && now < a.endTime) status = 'ongoing'
    else if (now >= a.endTime) status = 'ended'
    return {
      ...a,
      status: status,
      statusText: status === 'ongoing' ? '进行中' : (status === 'ended' ? '已结束' : '未开始'),
      timeText: util.formatDate(a.startTime, 'MM-DD HH:mm') + ' ~ ' + util.formatDate(a.endTime, 'MM-DD HH:mm'),
      countdownText: this.buildCountdown(a, status, now)
    }
  },

  // 倒计时文案：未开始 → X后开始；进行中 → 剩余X；已结束 → 无
  buildCountdown(a, status, now) {
    if (status === 'ended') return ''
    const diff = status === 'upcoming' ? (a.startTime - now) : (a.endTime - now)
    if (diff <= 0) return status === 'upcoming' ? '即将开始' : '即将结束'
    const days = Math.floor(diff / (24 * 3600 * 1000))
    const hours = Math.floor(diff % (24 * 3600 * 1000) / (3600 * 1000))
    const mins = Math.floor(diff % (3600 * 1000) / (60 * 1000))
    let text = ''
    if (days > 0) text = days + '天' + hours + '小时'
    else if (hours > 0) text = hours + '小时' + mins + '分'
    else text = mins + '分钟'
    return status === 'upcoming' ? (text + '后开始') : ('剩余 ' + text)
  },

  // 倒计时定时刷新（每 30 秒重算状态与文案）
  startCountdown() {
    this.stopCountdown()
    this._timer = setInterval(() => this.updateCountdowns(), 30 * 1000)
  },

  stopCountdown() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  },

  updateCountdowns() {
    if (!this._all || !this._all.length) return
    const decorated = this.data.activities.map(a => {
      const d = this.decorateActivity(a)
      // 仅在状态或倒计时文案变化时才需要 setData（由外层整体提交，避免频繁渲染）
      return d
    })
    this.setData({ activities: decorated })
  },

  // ===== 交互 =====

  // 点击日期：选中该天并在下方列表仅展示当天条目；再点同一天取消选中
  onDayTap(e) {
    const day = Number(e.currentTarget.dataset.day) // dataset 可能以字符串回传，统一转数值
    if (!day) return
    const next = this.data.selectedDay === day ? 0 : day
    this.setData({ selectedDay: next })
    this.refreshView()
  },

  // 取消日期选中，恢复整月列表
  clearSelectedDay() {
    if (!this.data.selectedDay) return
    this.setData({ selectedDay: 0 })
    this.refreshView()
  },

  prevMonth() {
    let { year, month } = this.data
    month--
    if (month < 1) { month = 12; year-- }
    this.setData({ year, month, selectedDay: 0 })
    this.refreshView()
  },

  nextMonth() {
    let { year, month } = this.data
    month++
    if (month > 12) { month = 1; year++ }
    this.setData({ year, month, selectedDay: 0 })
    this.refreshView()
  },

  backToday() {
    const now = new Date()
    // 回到今天：切回当月并选中今天（与进入页面的默认视图一致）
    this.setData({ year: now.getFullYear(), month: now.getMonth() + 1, selectedDay: now.getDate() })
    this.refreshView()
  },

  // 订阅「活动提醒」：活动开始前 1 小时服务端推送（resource-alert 巡检）
  subscribeActivity() {
    const tmplId = (CONFIG.SUBSCRIBE_TEMPLATES || {}).activity
    if (!tmplId) {
      wx.showModal({
        title: '暂未开启',
        content: '订阅模板未配置：需在小程序后台申请订阅消息模板，并填入 utils/config.js 的 SUBSCRIBE_TEMPLATES.activity',
        showCancel: false,
        confirmColor: '#6951FF'
      })
      return
    }
    util.track('activity_subscribe', {})
    wx.requestSubscribeMessage({
      tmplIds: [tmplId],
      success: (res) => {
        const result = res[tmplId]
        util.callCloud('feedback', {
          action: 'saveSubscribeAuth',
          template: 'activity',
          result: result === 'accept' ? 'accept' : 'reject'
        }).catch(() => {})
        if (result === 'accept') {
          wx.showToast({ title: '订阅成功', icon: 'success' })
        } else {
          wx.showToast({ title: '未开启提醒', icon: 'none' })
        }
      },
      fail: (err) => {
        console.error('[calendar] 订阅授权失败', err)
        wx.showToast({ title: '订阅失败，请重试', icon: 'none' })
      }
    })
  },

  // 资讯卡片点击：与首页资讯行为一致（跳PV / 复制原文链接 / 提示）
  onCardTap(e) {
    var item = e.currentTarget.dataset.item
    if (!item) return
    // 活动类卡片无点击行为
    if (!item.isNews) return
    if (item.target === 'pv') {
      util.navGuard('cal_news_pv', function() { wx.navigateTo({ url: '/packageA/pages/pv/index' }) })
    } else if (item.target === 'copy') {
      var text = item.officialUrl || item.summary || ''
      if (text) {
        wx.setClipboardData({
          data: text,
          success: function() { wx.showToast({ title: '原文链接已复制', icon: 'none' }) }
        })
      } else {
        wx.showToast({ title: '更多情报即将公开', icon: 'none' })
      }
    } else {
      wx.showToast({ title: '更多情报即将公开', icon: 'none' })
    }
  },

  goBack() {
    util.safeBack()
  }
})
