// pages/guide/index.js - 攻略中心
const util = require('../../utils/util.js')
const CONFIG = require('../../utils/config.js')
const MOCK = require('../../utils/mock.js')
const storage = require('../../utils/storage.js')
// 互动地图开关闸口：独立隔离模块，入口处前置检查，默认放行
const MAP_GATE = require('../../utils/map-gate.js')

// 分区标题：分区名本身已含「攻略」时不再重复追加（如「角色攻略」不应变成「角色攻略攻略」）
function categoryTitle(name) {
  if (!name) return '全部攻略'
  return /攻略$/.test(name) ? name : name + '攻略'
}

Page({
  // 图片加载失败 → 占位图（data-patch 为 setData 路径，全局防重复）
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

  data: {
    categories: [
      { key: 'character', name: '角色攻略', icon: '👤' },
      { key: 'newbie', name: '新手开荒', icon: '🌱' },
      { key: 'story', name: '世界观剧情', icon: '📖' },
      { key: 'team', name: '配队战斗', icon: '⚔️' },
      { key: 'map', name: '地图探索', icon: '🗺️' },
      { key: 'combat', name: '战斗养成', icon: '🗡️' }
    ],
    currentCat: '',
    currentCatName: '全部攻略',
    articleList: [],
    loading: true,
    // 自定义导航栏状态栏高度（px），onLoad 时动态读取
    statusBarH: 20,
    // 全局状态（任务28）：'loading' | 'empty' | 'error'，空值为正常展示
    status: 'loading',
    copyright: CONFIG.COPYRIGHT
  },

  // 自定义导航栏：动态适配状态栏高度（刘海屏/异形屏避让，防内容顶到胶囊底下）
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

  onLoad() {
    this.initStatusBar()
    // 任务30：恢复上次浏览的分类筛选
    const saved = storage.getFilter('guide')
    if (saved && saved.filters && saved.filters.currentCat) {
      const cat = saved.filters.currentCat
      const catName = this.data.categories.find(c => c.key === cat)
      this.setData({
        currentCat: cat,
        currentCatName: categoryTitle(catName && catName.name)
      })
    }
    this.loadArticles()
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(2)
    }
  },

  loadArticles() {
    this.setData({ loading: true, status: 'loading' })
    // 「角色攻略」分区：聚合已写深度攻略的角色（点击进入角色详情页看完整攻略）
    // 其他分区仍走文章资讯 login.getArticles
    if (this.data.currentCat === 'character') {
      util.callCloud('feedback', { action: 'getGuidedCharacters' }).then(res => {
        if (res && res.code === 0 && Array.isArray(res.data)) {
          this.applyList(res.data)
        } else {
          this.applyList([])
        }
      }).catch((err) => {
        // 任务28：真实网络异常且无数据 → 网络异常态（含重试按钮）
        if (util.isNetworkError(err) && this.data.articleList.length === 0) {
          this.setData({ status: 'error', loading: false })
          return
        }
        this.applyList([])
      }).then(() => {
        this.setData({ loading: false })
      })
      return
    }
    util.callCloud('login', { action: 'getArticles', category: this.data.currentCat }).then(res => {
      if (res && res.code === 0 && res.data) {
        this.applyList(res.data.list || res.data)
      } else {
        this.applyMock()
      }
    }).catch((err) => {
      // 任务28：真实网络异常且无数据 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err) && this.data.articleList.length === 0) {
        this.setData({ status: 'error', loading: false })
        return
      }
      this.applyMock()
    }).then(() => {
      this.setData({ loading: false })
    })
  },

  // 任务28：点击重试，重新发起请求
  onStatusRetry() {
    this.loadArticles()
  },

  // 任务28：空状态引导 → 跳转角色图鉴
  onStatusAction() {
    wx.switchTab({ url: '/pages/role/index' })
  },

  applyMock() {
    let list = MOCK.articles
    if (this.data.currentCat) {
      list = list.filter(a => a.category === this.data.currentCat)
    }
    this.applyList(list)
  },

  applyList(list) {
    const raw = list || []
    // 角色攻略卡片复用 article-card 渲染：补缩略图 + 元信息文本，加 type 标记用于点击分流
    const articleList = raw.map(item => {
      if (item.type === 'character') {
        const enriched = util.mergeCharData(item)
        return Object.assign({}, item, {
          thumb: util.getThumb(enriched, 'cover'),
          author: (item.positions && item.positions.length) ? item.positions.join(' · ') : (item.tagline || '深度攻略'),
          isSpoiler: false
        })
      }
      return util.normalizeCharImages(item)
    })
    // 任务28：无数据 → 统一空状态（含引导文案与按钮）
    this.setData({
      articleList: articleList,
      status: articleList.length === 0 ? 'empty' : ''
    })
  },

  goCategory(e) {
    const cat = e.currentTarget.dataset.cat
    // 地图探索是独立页面，不走分类筛选；关闭开关时弹窗提示、不进地图页
    if (cat === 'map') {
      MAP_GATE.enterMapPage({ callCloud: util.callCloud })
      return
    }
    // 三、战斗养成工具：暂时封禁，待数据填充后开放
    if (cat === 'combat') {
      wx.showToast({ title: '战斗养成工具整理中，暂未开放', icon: 'none' })
      return
    }
    const catName = this.data.categories.find(c => c.key === cat)
    this.setData({
      currentCat: this.data.currentCat === cat ? '' : cat,
      currentCatName: this.data.currentCat === cat ? '全部攻略' : categoryTitle(catName && catName.name)
    })
    // 任务30：持久化分类筛选
    storage.setFilter('guide', { currentCat: this.data.currentCat })
    this.loadArticles()
  },

  // 互动地图：后台开关关闭时点此只弹窗、不跳页
  goMap() {
    MAP_GATE.enterMapPage({ callCloud: util.callCloud })
  },

  goArticle(e) {
    const id = e.currentTarget.dataset.id
    const type = e.currentTarget.dataset.type
    // 角色攻略卡片 → 跳角色详情页看完整深度攻略
    if (type === 'character') {
      util.navGuard('char_' + id, () => wx.navigateTo({ url: '/packageA/pages/role-detail/index?id=' + id }))
      return
    }
    util.navGuard('g_article_' + id, () => wx.navigateTo({ url: '/packageA/pages/article/index?id=' + id }))
  },

  onPullDownRefresh() {
    this.loadArticles()
    setTimeout(() => wx.stopPullDownRefresh(), 1000)
  },

  // 支持分享给好友（游客免登录，接收方直接浏览）
  onShareAppMessage() {
    return {
      title: "归环攻略组 · 攻略合集",
      path: "/pages/guide/index"
    }
  }
})
