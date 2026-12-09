// pages/wiki/index.js - Wiki百科
var util = require('../../utils/util.js')
var CONFIG = require('../../utils/config.js')
var MOCK = require('../../utils/mock.js')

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
    keyword: '',
    searchResults: [],
    categories: MOCK.wikiCategories,
    hotWords: ['时间循环', '使灵', '亚达尔大陆', '命运骰子', '夏奈', '影犬', '42天循环', '人灵协同'],
    gameInfo: MOCK.gameInfo,
    spirits: [],
    showSpiritList: false,
    // 任务28：使灵图鉴区全局状态 'loading' | 'empty' | 'error'，空值为正常展示
    spiritStatus: 'loading',
    // 自定义导航栏状态栏高度（px），onLoad 时动态读取
    statusBarH: 20,
    copyright: CONFIG.COPYRIGHT
  },

  // 自定义导航栏：动态适配状态栏高度（刘海屏/异形屏避让，防内容顶到胶囊底下）
  initStatusBar: function () {
    try {
      var h = 0
      var app = getApp()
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

  onLoad: function () {
    this.initStatusBar()
    // 任务29：使灵数据从云开发数据库 spirits 集合读取（云不可用时降级本地）
    this.loadSpirits()
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(3)
    }
  },

  // 任务29：读取云端 spirits 集合（数据已由 data-migrate 云函数迁移入库）
  loadSpirits: function () {
    var that = this
    this.setData({ spiritStatus: 'loading' })
    util.callCloud('login', { action: 'getSpirits' }).then(function (res) {
      // 云端集合为空（未灌数据）时回退本地 MOCK，避免使灵列表空白
      if (res && res.code === 0 && Array.isArray(res.data) && res.data.length) {
        that.applySpirits(res.data)
      } else {
        that.applySpirits(MOCK.spirits)
      }
    }).catch(function (err) {
      // 任务28：真实网络异常且无数据 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err) && that.data.spirits.length === 0) {
        that.setData({ spiritStatus: 'error' })
        return
      }
      that.applySpirits(MOCK.spirits)
    })
  },

  applySpirits: function (list) {
    // 历史数据里的封面可能是包内路径（文件已迁云存储），统一改写成 fileID 再渲染，
    // 否则渲染层会去 __pageframe__ 找文件导致 404
    var spirits = (list || []).map(function (s) { return util.normalizeCharImages(s) })
    this.setData({
      spirits: spirits,
      spiritStatus: spirits.length === 0 ? 'empty' : ''
    })
  },

  // 任务28：网络异常重试
  onSpiritRetry: function () {
    this.loadSpirits()
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value })
  },

  doSearch: function () {
    var kw = this.data.keyword.trim()
    if (!kw) return
    var results = []
    // 搜索使灵（任务29：优先使用云端加载的使灵数据）
    var spirits = this.data.spirits.length ? this.data.spirits : MOCK.spirits
    spirits.forEach(function (s) {
      if (s.name.indexOf(kw) >= 0 || s.element.indexOf(kw) >= 0 || (s.character && s.character.indexOf(kw) >= 0) || s.desc.indexOf(kw) >= 0) {
        results.push({ type: '使灵', title: s.name, desc: s.character + ' · ' + s.element + '属性', cover: s.cover })
      }
    })
    // 搜索角色
    MOCK.characters.forEach(function (c) {
      if (c.name.indexOf(kw) >= 0 || c.element.indexOf(kw) >= 0 || (c.faction && c.faction.indexOf(kw) >= 0) || c.desc.indexOf(kw) >= 0) {
        results.push({ type: '颂灵者', title: c.name, desc: c.faction + ' · ' + c.element + '属性', cover: c.cover })
      }
    })
    // 搜索文章（当前攻略内容已下线，articles 为空数组，不会产生结果）
    MOCK.articles.forEach(function (a) {
      if (a.title.indexOf(kw) >= 0 || a.summary.indexOf(kw) >= 0) {
        results.push({ type: '攻略', title: a.title, desc: a.summary, cover: a.cover })
      }
    })
    // 搜索游戏信息
    var info = MOCK.gameInfo
    if (info.name.indexOf(kw) >= 0 || kw.indexOf('归环') >= 0) {
      results.push({ type: '游戏', title: info.name, desc: info.genre + ' · ' + info.developer, cover: '' })
    }
    if (info.features) {
      info.features.forEach(function (f) {
        if (f.title.indexOf(kw) >= 0 || f.desc.indexOf(kw) >= 0) {
          results.push({ type: '玩法', title: f.title, desc: f.desc, cover: '' })
        }
      })
    }
    this.setData({ searchResults: results.map(function (r) { return util.normalizeCharImages(r) }) })
  },

  searchWord: function (e) {
    this.setData({ keyword: e.currentTarget.dataset.word })
    this.doSearch()
  },

  goCategory: function (e) {
    var key = e.currentTarget.dataset.key
    if (key === 'spirit') {
      this.setData({ showSpiritList: !this.data.showSpiritList })
    } else if (key === 'character') {
      wx.switchTab({ url: '/pages/role/index' })
    } else if (key === 'map') {
      wx.showToast({ title: '互动地图维护中，暂未开放', icon: 'none' })
    } else {
      wx.showToast({ title: '该分类内容持续更新中', icon: 'none' })
    }
  },

  goSpiritDetail: function (e) {
    var id = e.currentTarget.dataset.id
    var spirits = this.data.spirits.length ? this.data.spirits : MOCK.spirits
    var spirit = spirits.find(function (s) { return s._id === id })
    if (!spirit) return
    // 通过使灵名找到对应角色
    var owner = MOCK.characters.find(function (c) { return c.spiritName === spirit.name })
    if (owner) {
      var url = '/packageA/pages/role-detail/index?id=' + owner._id
      util.navGuard('spirit_' + id, function () { wx.navigateTo({ url: url }) })
    }
  },

  // 搜索结果点击跳转：使灵/颂灵者 → 角色详情，攻略 → 文章详情
  goSearchResult: function (e) {
    var type = e.currentTarget.dataset.type
    var title = e.currentTarget.dataset.title
    var url = ''
    if (type === '使灵') {
      var spirits = this.data.spirits.length ? this.data.spirits : MOCK.spirits
      var spirit = spirits.find(function (s) { return s.name === title })
      var owner = spirit && MOCK.characters.find(function (c) { return c.spiritName === spirit.name })
      if (owner) url = '/packageA/pages/role-detail/index?id=' + owner._id
    } else if (type === '颂灵者') {
      var c = MOCK.characters.find(function (x) { return x.name === title })
      if (c) url = '/packageA/pages/role-detail/index?id=' + c._id
    } else if (type === '攻略') {
      var a = MOCK.articles.find(function (x) { return x.title === title })
      if (a) url = '/packageA/pages/article/index?id=' + a._id
    }
    if (url) {
      util.navGuard('sr_' + title, function () { wx.navigateTo({ url: url }) })
    } else {
      wx.showToast({ title: '详情页建设中', icon: 'none' })
    }
  },

  // 支持分享给好友（游客免登录，接收方直接浏览）
  onShareAppMessage() {
    return {
      title: "归环攻略组 · 游戏资料库",
      path: "/pages/wiki/index"
    }
  }
})
