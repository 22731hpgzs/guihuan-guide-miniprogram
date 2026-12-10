// pages/wiki/index.js - Wiki百科（2026-12-10 按老版资料站界面重构）
// 结构对齐老版：统计条 / 2×2 分类 / 使用说明 / 图鉴统计+属性筛选 / 归还者·使灵切换 / 大图网格
//              / 核心玩法 / 开发历程 / 内容范围 / 数据来源 / 页脚
// 数据链路沿用角色页：云端 getCharacters + 本地 MOCK 补充 + 删除墓碑过滤 + fileID 渲染
var util = require('../../utils/util.js')
var CONFIG = require('../../utils/config.js')
var MOCK = require('../../utils/mock.js')

var DELETED_KEY = 'gh_deleted_chars'
var ELEMENTS = ['光', '岩', '冰', '暗', '火', '水']

function readDeleted() {
  try {
    var d = wx.getStorageSync(DELETED_KEY)
    if (d && Array.isArray(d.ids)) return d
  } catch (e) {}
  return { ids: [], names: [] }
}

// 云端下发最新墓碑才覆盖本地；旧版云函数不下发时保留已有清单
function saveDeleted(res) {
  if (!res || res.code !== 0 ||
      !Array.isArray(res.deletedIds) || !Array.isArray(res.deletedNames)) {
    return readDeleted()
  }
  var d = {
    ids: res.deletedIds.map(String),
    names: res.deletedNames.map(String)
  }
  try { wx.setStorageSync(DELETED_KEY, d) } catch (e) {}
  return d
}

// 云端列表、MOCK 补充、离线兜底统一按 id + 名字过滤已下架角色
function filterDeleted(list, del) {
  if (!list || !list.length) return list || []
  if (!del || (!del.ids.length && !del.names.length)) return list
  var ids = {}
  var names = {}
  ;(del.ids || []).forEach(function (x) { ids[x] = 1 })
  ;(del.names || []).forEach(function (x) { names[x] = 1 })
  return list.filter(function (c) {
    if (!c) return false
    if (ids[String(c._id)]) return false
    if (c.name && names[String(c.name)]) return false
    return true
  })
}

Page({
  // 图片加载失败 → 先把残留包内路径改写成 fileID，仍失败才用占位图（data-patch 防重复）
  onImgError: function (e) {
    var patch = e.currentTarget.dataset.patch
    if (!patch) return
    if (!this._imgErrSet) this._imgErrSet = {}
    if (this._imgErrSet[patch]) return
    this._imgErrSet[patch] = true
    var cur = this.getDataByPath(patch)
    var cloud = cur ? util.toCloudPath(cur) : ''
    var data = {}
    data[patch] = (cloud && cloud !== cur) ? cloud : '/images/bg/empty-art.png'
    this.setData(data)
  },

  // 读取 'filteredCharacters[0].cover' 这类 data 路径的当前值
  getDataByPath: function (patch) {
    var parts = String(patch).replace(/\[(\d+)\]/g, '.$1').split('.')
    var cur = this.data
    for (var i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined) return ''
      cur = cur[parts[i]]
    }
    return typeof cur === 'string' ? cur : ''
  },

  data: {
    keyword: '',
    searchFocus: false,
    searchResults: [],
    statusBarH: 20,
    copyright: CONFIG.COPYRIGHT,
    gameInfo: MOCK.gameInfo,
    hotWords: ['时间循环', '使灵', '亚达尔大陆', '命运骰子', '夏奈', '影犬', '42天循环', '人灵协同'],

    // 静态文案区块
    guideRows: [
      { icon: '🔍', title: '搜索', desc: '直接搜索角色名、使灵名或玩法关键词，命中后可在结果中跳转对应详情页。' },
      { icon: '◈', title: '分类筛选', desc: '在「图鉴」区切换归还者 / 使灵，再按属性标签快速缩小范围。' },
      { icon: '✧', title: '图鉴', desc: '查看立绘、属性与稀有度，点击卡片进入对应详情页。' },
      { icon: '♟', title: '档案信息', desc: '开发历程与内容范围收录官方公开节点；外部链接以复制形式给出，小程序内不直接打开网页。' }
    ],
    scopeRows: [
      '仅收录官方已公开的信息（官方网站、BWIKI 归环WIKI、官方公告），不含未公开内容与剧情剧透。',
      '图鉴与档案随 BWIKI 同步自动更新；页面提示「本地资料」时表示当前展示的是项目内置整理版，可能滞后于官方。',
      '每条图鉴均可点击进入对应详情页；外部链接以复制形式给出，小程序内不直接打开网页。'
    ],

    // 统计与分类（count 在角色/使灵加载完成后回填）
    counts: { character: 0, spirit: 0, archive: 0, feature: 0 },
    statChips: [],
    categories: [],

    // 图鉴
    characters: [],
    filteredCharacters: [],
    charStatus: 'loading',
    spirits: [],
    filteredSpirits: [],
    spiritStatus: 'loading',
    dexTab: 'character',
    elementFilter: '',
    elementTags: []
  },

  initStatusBar: function () {
    try {
      var h = 0
      var app = getApp()
      if (app.globalData.systemInfo && app.globalData.systemInfo.statusBarHeight) {
        h = app.globalData.systemInfo.statusBarHeight
      } else if (wx.getWindowInfo) {
        h = wx.getWindowInfo().statusBarHeight || 0
      }
      if (h && h !== this.data.statusBarH) this.setData({ statusBarH: h })
    } catch (e) {}
  },

  onLoad: function () {
    this.initStatusBar()
    this.buildStaticSections()
    this.loadCharacters()
    this.loadSpirits()
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(3)
    }
  },

  // 分类卡 / 统计条：档案数=时间轴条数，玩法数=核心玩法条数
  buildStaticSections: function () {
    var info = MOCK.gameInfo || {}
    var archive = (info.timeline || []).length
    var feature = (info.features || []).length
    this.setData({
      counts: { character: 0, spirit: 0, archive: archive, feature: feature },
      categories: [
        { key: 'character', name: '归还者', icon: '◈', color: '#6951FF', count: 0 },
        { key: 'spirit', name: '使灵', icon: '✧', color: '#5A6CD6', count: 0 },
        { key: 'archive', name: '游戏档案', icon: '♟', color: '#B98A00', count: archive },
        { key: 'feature', name: '玩法机制', icon: '✦', color: '#4CAF50', count: feature }
      ],
      statChips: [
        { key: 'character', name: '归还者', icon: '◈', count: 0 },
        { key: 'spirit', name: '使灵', icon: '✧', count: 0 },
        { key: 'archive', name: '档案', icon: '♟', count: archive },
        { key: 'feature', name: '玩法', icon: '✦', count: feature }
      ]
    })
    this.buildElementTags()
  },

  // ---------- 角色：与角色图鉴页同一套云端 + MOCK + 墓碑逻辑 ----------
  loadCharacters: function () {
    var that = this
    var del = readDeleted()
    this.setData({ charStatus: 'loading' })
    util.callCloud('login', { action: 'getCharacters' }).then(function (res) {
      del = saveDeleted(res)
      var list
      if (res && res.code === 0 && res.data && res.data.length) {
        var cloudNames = {}
        res.data.forEach(function (c) { if (c && c.name) cloudNames[c.name] = 1 })
        var localOnly = (MOCK.characters || []).filter(function (c) {
          return c.name && !cloudNames[c.name]
        })
        list = res.data.concat(localOnly)
      } else {
        list = MOCK.characters || []
      }
      that.applyCharacters(filterDeleted(list, del))
    }).catch(function (err) {
      if (util.isNetworkError(err) && that.data.characters.length === 0) {
        that.setData({ charStatus: 'error' })
        return
      }
      that.applyCharacters(filterDeleted(MOCK.characters || [], del))
    })
  },

  applyCharacters: function (list) {
    var self = this
    var chars = (list || []).map(function (c) {
      return util.mergeCharData(util.normalizeCharImages(c) || c)
    })
    // 渲染统一走 fileID（ENABLE_TEMP_URL=false 时 resolveCloudUrls 直接返回空映射，
    // 由基础库按需换链接，避免 tempURL 过期后整片 403）
    var ids = []
    chars.forEach(function (c) { ids.push(c.cover, c.portrait) })
    util.resolveCloudUrls(ids).then(function (map) {
      var out = chars.map(function (c) {
        return util.applyResolved(c, ['cover', 'portrait'], map)
      })
      self.setData({ characters: out, charStatus: out.length ? '' : 'empty' })
      self.refreshCounts()
      self.applyDexFilter()
    })
  },

  onCharRetry: function () { this.loadCharacters() },

  // ---------- 使灵：云端 spirits 集合，空/异常时降级本地 MOCK ----------
  loadSpirits: function () {
    var that = this
    this.setData({ spiritStatus: 'loading' })
    util.callCloud('login', { action: 'getSpirits' }).then(function (res) {
      if (res && res.code === 0 && Array.isArray(res.data) && res.data.length) {
        that.applySpirits(res.data)
      } else {
        that.applySpirits(MOCK.spirits)
      }
    }).catch(function (err) {
      if (util.isNetworkError(err) && that.data.spirits.length === 0) {
        that.setData({ spiritStatus: 'error' })
        return
      }
      that.applySpirits(MOCK.spirits)
    })
  },

  applySpirits: function (list) {
    var self = this
    var spirits = (list || []).map(function (s) {
      var x = util.normalizeCharImages(s) || s
      var o = Object.assign({}, x)
      // 图鉴大图优先用使灵全身图，缺失时回退封面，均为 fileID / 占位图
      o.dexImage = o.portrait || o.cover || '/images/bg/empty-art.png'
      return o
    })
    var ids = []
    spirits.forEach(function (s) { ids.push(s.dexImage) })
    util.resolveCloudUrls(ids).then(function (map) {
      var out = spirits.map(function (s) {
        return util.applyResolved(s, ['dexImage'], map)
      })
      self.setData({ spirits: out, spiritStatus: out.length ? '' : 'empty' })
      self.refreshCounts()
      self.applyDexFilter()
    })
  },

  onSpiritRetry: function () { this.loadSpirits() },

  // ---------- 统计、属性标签、筛选 ----------
  refreshCounts: function () {
    var counts = {
      character: this.data.characters.length,
      spirit: this.data.spirits.length,
      archive: (MOCK.gameInfo.timeline || []).length,
      feature: (MOCK.gameInfo.features || []).length
    }
    var cats = this.data.categories.map(function (c) {
      return Object.assign({}, c, { count: counts[c.key] || 0 })
    })
    var chips = this.data.statChips.map(function (c) {
      return Object.assign({}, c, { count: counts[c.key] || 0 })
    })
    this.setData({ counts: counts, categories: cats, statChips: chips })
  },

  buildElementTags: function () {
    var src = this.data.dexTab === 'character'
      ? this.data.characters : this.data.spirits
    var map = {}
    ;(src || []).forEach(function (c) {
      if (c.element) map[c.element] = (map[c.element] || 0) + 1
    })
    var tags = [{ name: '全部', count: (src || []).length }]
    ELEMENTS.forEach(function (e) {
      if (map[e]) tags.push({ name: e, count: map[e] })
    })
    // 兼容后台新增的自定义属性
    Object.keys(map).forEach(function (e) {
      if (ELEMENTS.indexOf(e) < 0) tags.push({ name: e, count: map[e] })
    })
    this.setData({ elementTags: tags })
  },

  applyDexFilter: function () {
    var f = this.data.elementFilter
    var pick = function (list) {
      return (list || []).filter(function (c) {
        return !f || f === '全部' || c.element === f
      })
    }
    this.setData({
      filteredCharacters: pick(this.data.characters),
      filteredSpirits: pick(this.data.spirits)
    })
    this.buildElementTags()
  },

  setElementFilter: function (e) {
    var name = e.currentTarget.dataset.name
    this.setData({ elementFilter: name === '全部' ? '' : name })
    this.applyDexFilter()
  },

  switchDexTab: function (e) {
    var tab = e.currentTarget.dataset.tab
    if (tab === this.data.dexTab) return
    this.setData({ dexTab: tab, elementFilter: '' })
    this.applyDexFilter()
  },

  // ---------- 分类卡 / 统计条跳转 ----------
  goCategory: function (e) {
    var key = e.currentTarget.dataset.key
    if (key === 'character' || key === 'spirit') {
      this.setData({ dexTab: key, elementFilter: '' })
      this.applyDexFilter()
      this.scrollTo('sec-dex')
    } else if (key === 'archive') {
      this.scrollTo('sec-timeline')
    } else if (key === 'feature') {
      this.scrollTo('sec-features')
    }
  },

  onChipTap: function (e) {
    this.goCategory(e)
  },

  scrollTo: function (id) {
    // 旧基础库不支持 selector，会走 fail 回调而不是抛异常，这里降级回顶部
    try {
      wx.pageScrollTo({
        selector: '#' + id,
        duration: 300,
        fail: function () { wx.pageScrollTo({ scrollTop: 0, duration: 300 }) }
      })
    } catch (e) {
      wx.pageScrollTo({ scrollTop: 0, duration: 300 })
    }
  },

  // ---------- 搜索 ----------
  onSearch: function (e) {
    this.setData({ keyword: e.detail.value })
  },

  onSearchBlur: function () {
    if (this.data.searchFocus) this.setData({ searchFocus: false })
  },

  focusSearch: function () {
    var that = this
    wx.pageScrollTo({ scrollTop: 0, duration: 200 })
    setTimeout(function () { that.setData({ searchFocus: true }) }, 220)
  },

  clearSearch: function () {
    this.setData({ keyword: '', searchResults: [], searchFocus: false })
  },

  doSearch: function () {
    var kw = this.data.keyword.trim()
    if (!kw) return
    var results = []
    var spirits = this.data.spirits.length ? this.data.spirits : (MOCK.spirits || [])
    spirits.forEach(function (s) {
      if (s.name.indexOf(kw) >= 0 || (s.element && s.element.indexOf(kw) >= 0) ||
          (s.character && s.character.indexOf(kw) >= 0) || (s.desc && s.desc.indexOf(kw) >= 0)) {
        results.push({ type: '使灵', title: s.name, desc: s.character + ' · ' + s.element + '属性', cover: s.portrait || s.cover })
      }
    })
    var chars = this.data.characters.length ? this.data.characters : (MOCK.characters || [])
    chars.forEach(function (c) {
      if ((c.name && c.name.indexOf(kw) >= 0) || (c.element && c.element.indexOf(kw) >= 0) ||
          (c.faction && c.faction.indexOf(kw) >= 0) || (c.desc && c.desc.indexOf(kw) >= 0)) {
        results.push({ type: '颂灵者', title: c.name, desc: c.faction + ' · ' + c.element + '属性', cover: c.cover })
      }
    })
    ;(MOCK.articles || []).forEach(function (a) {
      if (a.title.indexOf(kw) >= 0 || (a.summary && a.summary.indexOf(kw) >= 0)) {
        results.push({ type: '攻略', title: a.title, desc: a.summary, cover: a.cover })
      }
    })
    var info = MOCK.gameInfo || {}
    if (info.name && (info.name.indexOf(kw) >= 0 || kw.indexOf('归环') >= 0)) {
      results.push({ type: '游戏', title: info.name, desc: info.genre + ' · ' + info.developer, cover: '' })
    }
    ;(info.features || []).forEach(function (f) {
      if (f.title.indexOf(kw) >= 0 || f.desc.indexOf(kw) >= 0) {
        results.push({ type: '玩法', title: f.title, desc: f.desc, cover: '' })
      }
    })
    this.setData({
      searchResults: results.map(function (r) { return util.normalizeCharImages(r) })
    })
  },

  searchWord: function (e) {
    this.setData({ keyword: e.currentTarget.dataset.word })
    this.doSearch()
  },

  // ---------- 跳转 ----------
  goRoleDetail: function (e) {
    var id = e.currentTarget.dataset.id
    if (!id) return
    util.navGuard('wiki_role_' + id, function () {
      wx.navigateTo({ url: '/packageA/pages/role-detail/index?id=' + id })
    })
  },

  goSpiritDetail: function (e) {
    var id = e.currentTarget.dataset.id
    var spirits = this.data.spirits.length ? this.data.spirits : (MOCK.spirits || [])
    var spirit = spirits.find(function (s) { return s._id === id })
    if (!spirit) return
    var owner = (MOCK.characters || []).find(function (c) { return c.spiritName === spirit.name })
    if (owner) {
      var url = '/packageA/pages/role-detail/index?id=' + owner._id
      util.navGuard('spirit_' + id, function () { wx.navigateTo({ url: url }) })
    }
  },

  goSearchResult: function (e) {
    var type = e.currentTarget.dataset.type
    var title = e.currentTarget.dataset.title
    var url = ''
    if (type === '使灵') {
      var spirits = this.data.spirits.length ? this.data.spirits : (MOCK.spirits || [])
      var spirit = spirits.find(function (s) { return s.name === title })
      var owner = spirit && (MOCK.characters || []).find(function (c) { return c.spiritName === spirit.name })
      if (owner) url = '/packageA/pages/role-detail/index?id=' + owner._id
    } else if (type === '颂灵者') {
      var chars = this.data.characters.length ? this.data.characters : (MOCK.characters || [])
      var c = chars.find(function (x) { return x.name === title })
      if (c) url = '/packageA/pages/role-detail/index?id=' + c._id
    } else if (type === '攻略') {
      var a = (MOCK.articles || []).find(function (x) { return x.title === title })
      if (a) url = '/packageA/pages/article/index?id=' + a._id
    }
    if (url) {
      util.navGuard('sr_' + title, function () { wx.navigateTo({ url: url }) })
    } else {
      wx.showToast({ title: '详情页建设中', icon: 'none' })
    }
  },

  // 支持分享给好友（游客免登录，接收方直接浏览）
  onShareAppMessage: function () {
    return {
      title: '归环攻略组 · 游戏资料库',
      path: '/pages/wiki/index'
    }
  }
})
