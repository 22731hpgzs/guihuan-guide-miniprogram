// pages/role/index.js - 角色图鉴
const util = require('../../utils/util.js')
const CONFIG = require('../../utils/config.js')
const MOCK = require('../../utils/mock.js')
const storage = require('../../utils/storage.js')

// 后台删除角色时云端会下发「墓碑」（deletedIds / deletedNames）。
// 本地持久化一份，让列表页与详情页在所有数据来源上都尊重删除结果。
const DELETED_KEY = 'gh_deleted_chars'

function readDeleted() {
  try {
    const d = wx.getStorageSync(DELETED_KEY)
    if (d && Array.isArray(d.ids)) return d
  } catch (e) {}
  return { ids: [], names: [] }
}

// 旧版云函数不下发墓碑字段时保留本地已有数据，绝不把已存的下架清单清空
function saveDeleted(res) {
  if (!res || res.code !== 0 ||
      !Array.isArray(res.deletedIds) || !Array.isArray(res.deletedNames)) {
    return readDeleted()
  }
  const d = {
    ids: res.deletedIds.map(String),
    names: res.deletedNames.map(String)
  }
  try { wx.setStorageSync(DELETED_KEY, d) } catch (e) {}
  return d
}

// 云端列表、本地 MOCK 补充、离线兜底、缓存，统一按 id + 名字过滤已删除角色
function filterDeleted(list, del) {
  if (!list || !list.length) return list || []
  if (!del || (!del.ids.length && !del.names.length)) return list
  const ids = new Set(del.ids || [])
  const names = new Set(del.names || [])
  return list.filter(function (c) {
    if (!c) return false
    if (ids.has(String(c._id))) return false
    if (c.name && names.has(String(c.name))) return false
    return true
  })
}

function enrichElementCode(item) {
  if (!item) return item
  item.elementCode = util.getElementCode(item.element)
  return item
}

// 云端数据字段兜底：先合并本地 MOCK 再补 elementCode + 列表缩略图字段（任务31）
function enrichChar(item) {
  var enriched = enrichElementCode(util.mergeCharData(item))
  if (enriched) {
    // 列表页统一读取压缩小图（thumb），详情页由 role-detail 换高清图
    enriched.coverThumb = util.getThumb(enriched, 'cover')
  }
  return enriched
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
    // 残留的包内路径先改写成同路径 fileID，实在不行才退回占位图
    var cur = this.getDataByPath(patch)
    var cloud = cur ? util.toCloudPath(cur) : ''
    data[patch] = (cloud && cloud !== cur) ? cloud : '/images/bg/empty-art.png'
    this.setData(data)
  },

  // 按 'filteredList[0].portrait' / 'currentChar.coverThumb' 读取 data 当前值
  getDataByPath(patch) {
    var parts = String(patch).replace(/\[(\d+)\]/g, '.$1').split('.')
    var cur = this.data
    for (var i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined) return ''
      cur = cur[parts[i]]
    }
    return typeof cur === 'string' ? cur : ''
  },

  data: {
    list: [],
    filteredList: [],
    currentIdx: 0,
    currentChar: null,
    heroAnim: true,
    loading: true,
    // 自定义导航栏状态栏高度（px），onLoad 时动态读取
    statusBarH: 20,
    // 全局状态（任务28）：'loading' | 'empty' | 'error'，空值为正常展示
    status: 'loading',
    filters: { rarity: '', element: '' },
    homeSection: CONFIG.HOME_SECTION,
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
    // 任务30：恢复上次保存的筛选条件（rarity + element）
    const saved = storage.getFilter('role')
    if (saved && saved.filters) {
      this.setData({
        filters: {
          rarity: saved.filters.rarity || '',
          element: saved.filters.element || ''
        }
      })
    }
    this.loadCharacters()
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setSelected(1)
    }
  },

  loadCharacters() {
    this.setData({ loading: true, status: 'loading' })
    let del = readDeleted()
    const cached = util.getCache('characters')
    if (cached) {
      this.applyList(filterDeleted(cached, del))
    }

    util.callCloud('login', { action: 'getCharacters' }).then(res => {
      // 云端下发最新墓碑，先落本地（详情页、离线兜底都要用），再过滤所有来源
      del = saveDeleted(res)
      if (res && res.code === 0 && res.data && res.data.length) {
        // 云端为主，本地 MOCK 中云端没有的角色追加进来（按 name 去重，云端优先）
        // 目的：手动新增的云端角色与本地 MOCK 角色一并展示，不因云端有数据就丢弃本地那批
        const cloudNames = new Set()
        res.data.forEach(c => { if (c && c.name) cloudNames.add(c.name) })
        const localOnly = (MOCK.characters || []).filter(c => c.name && !cloudNames.has(c.name))
        // 关键：MOCK 补充也必须过墓碑，否则后台删掉的角色会被本地数据「复活」
        this.applyList(filterDeleted(res.data.concat(localOnly), del))
      } else {
        // 云端集合为空（未灌数据 / 角色全被删除）时回退本地 MOCK，同样过滤已删角色
        this.applyList(filterDeleted(MOCK.characters, del))
      }
    }).catch((err) => {
      // 任务28：真实网络异常且本地无数据 → 展示网络异常态（含重试按钮）
      if (util.isNetworkError(err) && this.data.list.length === 0) {
        this.setData({ status: 'error', loading: false })
        return
      }
      this.applyList(filterDeleted(MOCK.characters, del))
    }).then(() => {
      this.setData({ loading: false })
    })
  },

  // 任务28：网络异常 → 点击重试，重新发起请求
  onStatusRetry() {
    this.loadCharacters()
  },

  // 任务28：空状态 → 引导按钮「重置筛选」
  onStatusAction() {
    this.resetFilter()
  },

  applyList(list) {
    const enriched = list.map(enrichChar)
    // 图片加载优化：批量把 fileID 换成 https（与首页共用同一份链接缓存，命中 HTTP 缓存）
    const ids = []
    enriched.forEach(function (c) { ids.push(c.cover, c.portrait, c.coverThumb, c.spiritCover) })
    const self = this
    util.resolveCloudUrls(ids).then(function (map) {
      const out = enriched.map(function (c) {
        return util.applyResolved(c, ['cover', 'portrait', 'coverThumb', 'spiritCover'], map)
      })
      // 缓存整份列表：详情页在云端详情接口失败时按 id 兜底，
      // 避免「查不到就显示 MOCK 第一个角色」这种张冠李戴
      try { wx.setStorageSync('gh_char_list', out) } catch (e) {}
      self.setData({ list: out })
      self.applyFilter()
    })
  },

  setFilter(e) {
    const key = e.currentTarget.dataset.key
    const val = e.currentTarget.dataset.val
    const filters = Object.assign({}, this.data.filters)
    filters[key] = filters[key] === val ? '' : val
    this.setData({ filters: filters })
    this.applyFilter()
    this.saveFilters()
  },

  // 任务30：筛选条件变化时持久化到本地 storage
  saveFilters() {
    storage.setFilter('role', {
      rarity: this.data.filters.rarity,
      element: this.data.filters.element
    })
  },

  // 任务30：一键清空筛选条件（同时清除缓存）
  resetFilter() {
    this.setData({
      filters: { rarity: '', element: '' }
    })
    storage.clearFilter('role')
    this.applyFilter()
  },

  applyFilter() {
    // this.data.list 已在 applyList 中完成 enrich，过滤时直接复用，避免重复富化开销
    let list = this.data.list
    const f = this.data.filters
    if (f.rarity !== '') {
      list = list.filter(c => c.rarity === Number(f.rarity))
    }
    if (f.element) {
      list = list.filter(c => c.element === f.element)
    }
    // 默认显示当前选中第一个角色
    const currentIdx = this.data.currentIdx >= list.length ? 0 : this.data.currentIdx
    const currentChar = list[currentIdx] || null
    // 任务28：过滤后为空 → 统一空状态（含引导按钮）
    const status = list.length === 0 ? 'empty' : ''
    this.setData({
      filteredList: list,
      currentIdx: currentIdx,
      currentChar: this.applyHeroOverride(currentChar),
      status: this.data.status === 'error' ? 'error' : status
    })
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

  // 选中 iCON 切换当前角色（带重播动画，清除旧定时器防连点错乱）
  selectChar(e) {
    const idx = e.currentTarget.dataset.index
    if (idx === this.data.currentIdx) return
    if (this._selectTimer) clearTimeout(this._selectTimer)
    this.setData({ heroAnim: false })
    this._selectTimer = setTimeout(() => {
      this._selectTimer = null
      this.setData({
        currentIdx: idx,
        currentChar: this.applyHeroOverride(this.data.filteredList[idx]),
        heroAnim: true
      })
    }, 120)
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id || (this.data.currentChar && this.data.currentChar._id)
    if (!id) return
    util.navGuard('char_' + id, () => wx.navigateTo({ url: '/packageA/pages/role-detail/index?id=' + id }))
  },

  toast(e) {
    wx.showToast({ title: e.currentTarget.dataset.text, icon: 'none' })
  },

  onPullDownRefresh() {
    this.loadCharacters()
    setTimeout(() => wx.stopPullDownRefresh(), 1000)
  },

  // 支持分享给好友（游客免登录，接收方直接浏览）
  onShareAppMessage() {
    return {
      title: "归环攻略组 · 颂灵者图鉴",
      path: "/pages/role/index"
    }
  }
})
