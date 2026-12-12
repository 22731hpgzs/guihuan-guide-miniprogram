// pages/index/index.js - 首页
const util = require('../../utils/util.js')
const CONFIG = require('../../utils/config.js')
const MOCK = require('../../utils/mock.js')
const storage = require('../../utils/storage.js')
// 互动地图开关闸口：独立隔离模块，入口处前置检查，默认放行
const MAP_GATE = require('../../utils/map-gate.js')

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
    // 顶部公告横幅：优先展示最新一条官方动态（wiki-sync 自动同步），
    // 无官方动态时回退活动日历（进行中/即将开始），再无则显示占位
    activityBanner: null,
    // 首页工具八宫格（老版布局）：tone 控制图标配色分组，badge 为可选角标
    // 全部入口复用已有页面，不新增数据收集
    tools: [
      { key: 'role',      name: '颂灵者图鉴', icon: '✧', tone: 'violet', badge: 'HOT' },
      { key: 'wiki',      name: 'Wiki百科',   icon: '✦', tone: 'cyan' },
      { key: 'redeem',    name: '兑换码',     icon: '❖', tone: 'violet' },
      { key: 'pv',        name: 'PV专区',     icon: '▶', tone: 'cyan' },
      { key: 'favorites', name: '我的收藏',   icon: '♡', tone: 'violet' },
      { key: 'map',       name: '互动地图',   icon: '◈', tone: 'gold',  badge: '测试服', badgeType: 'test' },
      { key: 'feedback',  name: '意见反馈',   icon: '✎', tone: 'gold' },
      { key: 'about',     name: '关于我们',   icon: 'ⓘ', tone: 'blue' }
    ],
    // 活动日历长条卡：展示最新一条活动描述（与顶部官方动态横幅互补，不重复）
    calendarCard: { latest: '活动上线后将在此提醒' }
  },

  onLoad() {
    this.initStatusBar()
    this._lastLoadAt = Date.now() // onShow 重校验基准（首次 onShow 紧随 onLoad，不会重复加载）
    this._bannerLoadedOnce = false // 标记横幅是否已由 onLoad 加载过
    this.loadData()
    this.loadActivityBanner()
    this._bannerLoadedOnce = true
  },

  // 图片加载失败 → 占位图（data-patch 为 setData 路径）
  onImgError(e) {
    var patch = e.currentTarget.dataset.patch
    if (!patch) return
    if (!this._imgErrSet) this._imgErrSet = {}
    if (this._imgErrSet[patch]) return
    this._imgErrSet[patch] = true
    var data = {}
    // 资讯封面加载失败：不要塞占位图（那又是一块灰），直接切成「标签色块」
    if (patch.indexOf('hotNews') === 0) {
      data[patch] = ''
      data[patch.replace(/\.thumb$/, '.art')] = false
      this.setData(data)
      return
    }
    // 图片已整体迁到云存储，包内不再保留副本。若还有残留的 "/images/xxx.jpg"
    // 走到这里（旧缓存/旧数据），先尝试改写成同路径的 fileID，真的不行才退回占位图，
    // 避免一有 404 就整块变成灰色占位
    var cur = this.getDataByPath(patch)
    var cloud = cur ? util.toCloudPath(cur) : ''
    data[patch] = (cloud && cloud !== cur) ? cloud : '/images/bg/empty-art.png'
    this.setData(data)
  },

  // 按 'upPool[0].portrait' / 'currentChar.coverThumb' 这类 patch 路径读取当前 data 值
  getDataByPath(patch) {
    var parts = String(patch).replace(/\[(\d+)\]/g, '.$1').split('.')
    var cur = this.data
    for (var i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined) return ''
      cur = cur[parts[i]]
    }
    return typeof cur === 'string' ? cur : ''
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
    // 每次回到首页都静默刷新公告横幅（官方动态可能随时更新）
    // 首次 onShow 紧随 onLoad，横幅已在 onLoad 加载过，这里跳过避免重复请求
    if (this._bannerLoadedOnce) {
      this.loadActivityBanner()
    }
    // 首页是 tab 页，onLoad 整个小程序会话只执行一次：
    // 小程序切后台后从微信"最近使用"/外部重新进入时，首页会一直展示旧数据，
    // 与点进去的活动日历页（每次进入都拉最新）不一致——距上次加载超 10 分钟时静默刷新
    if (this._lastLoadAt && Date.now() - this._lastLoadAt > 10 * 60 * 1000) {
      this._lastLoadAt = Date.now()
      this.loadData(true)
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

  // ===== 顶部公告横幅 =====
  // 数据优先级：最新官方动态（wiki-sync 每 30 分钟同步）> 活动日历（进行中/即将开始）> 占位
  // 官方动态不依赖时间区间解析，任何抓取到的动态都能上横幅，比活动日历覆盖面更广。
  // SWR：缓存仅用于秒开首屏，始终后台拉最新；失败静默降级，不阻塞首页。
  loadActivityBanner() {
    // 先用缓存秒开（活动缓存 + 官方动态缓存）
    const cache = storage.getActivityCache()
    if (cache) this._cachedActivities = cache.list
    const newsCache = storage.getOfficialNewsCache && storage.getOfficialNewsCache()
    if (newsCache) this._cachedOfficialNews = newsCache.list

    // 并行拉取：官方动态（只取 autoSync 条目）+ 活动列表，任一成功都能更新横幅
    Promise.all([
      util.callCloud('login', { action: 'getNews', autoSync: true, pageSize: 10 })
        .then(res => (res && res.code === 0 && Array.isArray(res.data)) ? res.data : null)
        .catch(() => null),
      util.callCloud('feedback', { action: 'getActivities' })
        .then(res => (res && res.code === 0 && Array.isArray(res.data)) ? res.data : null)
        .catch(() => null)
    ]).then(([newsList, actList]) => {
      if (newsList) {
        storage.setOfficialNewsCache && storage.setOfficialNewsCache(newsList)
        this._officialNews = newsList
      } else if (newsCache) {
        this._officialNews = newsCache.list
      }
      if (actList) {
        storage.setActivityCache(actList)
        this._activityList = actList
      } else if (cache) {
        this._activityList = cache.list
      }
      this.applyBanner()
    })
  },

  // 决定横幅展示内容：官方动态优先，其次活动，最后占位
  applyBanner() {
    // 活动日历长条卡独立于顶部公告横幅：始终取活动列表最新一条，
    // 避免「顶部是官方动态、日历卡也显示同一条」的重复
    this.applyCalendarCard(this._activityList)

    // 1) 最新一条官方动态（autoSync 条目，按 publishTime 倒序取第一条）
    //    注意：publishTime 为 0/缺失时（早期抓取记录无时间）排到最后，但仍可兜底展示，
    //    不能因为时间字段缺失就让横幅整条消失。
    const official = (this._officialNews || [])
      .filter(n => n && n.status === 'published' && n.autoSync === true)
      .sort((a, b) => (b.publishTime || b.officialSyncTime || 0) - (a.publishTime || a.officialSyncTime || 0))

    if (official.length) {
      const n = official[0]
      const name = this.formatOfficialTitle(n.title)
      // 内容未变化时不 setData，避免每次进入首页无谓触发一次视图层 diff
      const cur = this.data.activityBanner
      if (cur && cur.type === 'official' && cur.name === name) {
        const time = this.formatOfficialDate(n.publishTime || n.officialSyncTime)
        if (cur.countdownText === time) return
      }
      this.setData({
        activityBanner: {
          type: 'official',
          name: name,
          statusClass: 'official',
          statusText: '官方动态',
          countdownText: this.formatOfficialDate(n.publishTime || n.officialSyncTime)
        }
      })
      return
    }

    // 2) 回退到活动日历
    this.applyActivityBanner(this._activityList && this._activityList.length ? this._activityList : MOCK.activities)
  },

  // 活动日历长条卡：取最新一条活动的描述（无描述则取标题），单行截断
  // 与顶部公告横幅同源（_activityList：云端 feedback.getActivities / 本地 MOCK 兜底），
  // 不新增云调用，也不涉及任何用户信息
  applyCalendarCard(list) {
    const arr = (list && list.length) ? list : MOCK.activities
    const sorted = arr.slice().sort(function (a, b) {
      return Number(b.startTime || b.publishTime || 0) - Number(a.startTime || a.publishTime || 0)
    })
    const latest = sorted[0]
    let text = latest ? (latest.desc || latest.title || '') : ''
    if (!text) text = '查看最新活动与日程安排'
    if (text.length > 34) text = text.slice(0, 34) + '…'
    const cur = this.data.calendarCard
    if (cur && cur.latest === text) return
    this.setData({ calendarCard: { latest: text } })
  },

  // 官方动态发布时间文案：'今天 14:30' / '昨天 09:15' / '08-21'
  formatOfficialDate(ts) {
    const t = Number(ts)
    if (!t) return ''
    const d = new Date(t)
    const p = n => (n < 10 ? '0' + n : '' + n)
    const now = new Date()
    const isSameDay = (a, b) => a.getFullYear() === b.getFullYear()
      && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
    const yesterday = new Date(now.getTime() - 24 * 3600 * 1000)
    const hm = p(d.getHours()) + ':' + p(d.getMinutes())
    if (isSameDay(d, now)) return '今天 ' + hm
    if (isSameDay(d, yesterday)) return '昨天 ' + hm
    return p(d.getMonth() + 1) + '-' + p(d.getDate())
  },

  // 横幅标题瘦身：wiki-sync 抓取时把正文首行整段当 title（QQ 频道首行常无换行，
  // 微博正文也是单行），单行最多展示约 18 字，长标题会被省略号截断得毫无信息量。
  // 处理链：去 #话题# 装饰 → 按「首个句子边界」切断 → 24 字硬截断兜底
  formatOfficialTitle(raw) {
    let t = String(raw || '').replace(/\s+/g, ' ').trim()
    // 去掉 #话题# / 【】前缀装饰，避免"标题"变成一个空壳话题词
    t = t.replace(/#[^#]{1,30}#/g, ' ').replace(/\s+/g, ' ').trim()
    if (!t) return '官方动态'
    // 首个句子边界（。！？；）→ 只取第一句；逗号不算边界，否则"《归环》「再日谈测试」
    // 招募实机PV 欢迎回来，归还者"会被从第一个逗号处砍成半句，丢掉了核心信息
    const cut = t.search(/[。！？!?；;]/)
    if (cut > 0 && cut <= 30) t = t.slice(0, cut).trim()
    if (!t) return '官方动态'
    // 仍过长时按 24 字硬截断，保证与单行宽度匹配
    return t.length > 24 ? t.slice(0, 24) + '…' : t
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
    const upPool = ((data.upPool && data.upPool.length) ? data.upPool : MOCK.upPool)
      .map(function (c) { return util.normalizeCharImages(c) })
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
    // 资讯封面兜底：官方动态是从微博/QQ频道抓的，本身没有配图，历史上统一写
    // empty-art.png / logo.png，渲染出来就是一排灰块。这里做两件事：
    //   1) target=pv 的条目直接用对应 PV 的封面（真实官方物料，观感最好）
    //   2) 仍然没有配图的条目标记 art=false，由 wxml 渲染成「标签色块」而不是破图
    const pvCover = {}
    ;(MOCK.pvs || []).forEach(function (p) { if (p && p._id && p.cover) pvCover[p._id] = p.cover })
    const isArt = function (src) {
      return !!src && String(src).indexOf('empty-art') < 0 && String(src).indexOf('/images/logo/') < 0
    }
    hotNews = hotNews.map(function (n) {
      if (!n) return n
      // 云端 news 集合里的历史封面仍是包内路径（如 /images/characters/portrait/xxx.jpg），
      // 包内文件已全部迁到云存储并删除，直接渲染会让渲染层去 __pageframe__ 找文件 → 404。
      // 这里先统一改写成同路径 fileID，图片依旧能正常显示
      const q = util.normalizeCharImages(n)
      let cover = q.thumb || q.cover || ''
      if (q.target === 'pv' && q.targetId && pvCover[q.targetId]) cover = pvCover[q.targetId]
      const art = isArt(cover)
      return Object.assign({}, q, { cover: art ? cover : '', thumb: '', art: art })
    })
    // 图片加载优化：把所有 fileID 一次性批量换成 https 临时链接（缓存 100 分钟），
    // 避免十几张图各自向云存储换链接；同一张图在角色页/详情页复用同一链接命中 HTTP 缓存
    const imgIds = []
    upPool.forEach(function (c) { imgIds.push(c.cover, c.portrait, c.spiritCover) })
    hotNews.forEach(function (n) { imgIds.push(n.cover, n.thumb) })
    const self = this
    // 换链接最多等 800ms：超时就先用 fileID 渲染（<image> 自己也能加载），
    // 不能为了优化把首屏卡在骨架屏上
    let committed = false
    const commit = function (map) {
      if (committed) return
      committed = true
      const pool = map
        ? upPool.map(function (c) { return util.applyResolved(c, ['cover', 'portrait', 'spiritCover'], map) })
        : upPool
      const news = map
        ? hotNews.map(function (n) { return util.applyResolved(n, ['cover', 'thumb'], map) })
        : hotNews
      self.setData({
        upPool: pool,
        currentUp: self.applyHeroOverride(pool[0] || null),
        currentUpIndex: 0,
        heroAnim: true,
        recruit: recruit,
        hotNews: news,
        status: ''
      })
    }
    util.resolveCloudUrls(imgIds).then(commit)
    setTimeout(function () { commit(null) }, 800)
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

  // 互动地图（基础版：示意数据，工具格已标注「测试服」）
  // 后台开关关闭时点此只弹窗、不跳页（fail-open，异常照常放行）
  goMap() {
    MAP_GATE.enterMapPage({ callCloud: util.callCloud })
  },

  goTab(e) {
    const tab = e.currentTarget.dataset.tab
    wx.switchTab({ url: '/pages/' + tab + '/index' })
  },

  // 工具八宫格统一分发：全部复用已有页面，未开放的入口沿用原有提示
  onToolTap(e) {
    const key = e.currentTarget.dataset.key
    if (key === 'role' || key === 'wiki') {
      wx.switchTab({ url: '/pages/' + key + '/index' })
      return
    }
    if (key === 'favorites') { this.goFavorites(); return }
    if (key === 'about') { this.showAbout(); return }
    if (key === 'map') { this.goMap(); return }
    if (key === 'pv') { this.goPV(); return }
    if (key === 'feedback') { this.goFeedback(); return }
    if (key === 'redeem') { this.goRedeem(); return }
  },

  // 我的收藏（与「我的」页同一二级页面）
  goFavorites() {
    util.navGuard('favorites_home', () => wx.navigateTo({ url: '/packageA/pages/favorites/index' }))
  },

  // 关于我们：与「我的」页 showAbout 一致的弹窗与协议入口
  showAbout() {
    wx.showModal({
      title: '关于归环攻略组',
      content: '归环攻略组是玩家自发组建的非盈利攻略团队，所有素材版权归《归环》官方所有，仅用于玩家交流。\n联系我们：3039220593@qq.com',
      cancelText: '查看协议',
      confirmText: '知道了',
      confirmColor: '#6951FF',
      success: function (res) {
        if (!res.cancel) return
        wx.showActionSheet({
          itemList: ['用户服务协议', '隐私政策'],
          itemColor: '#6951FF',
          success: function (r) {
            if (r.tapIndex === 0) wx.navigateTo({ url: '/pages/agreement/terms/index' })
            else if (r.tapIndex === 1) wx.navigateTo({ url: '/pages/agreement/privacy/index' })
          }
        })
      }
    })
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
