// pages/role-detail/index.js - 角色详情
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')
const MOCK = require('../../../utils/mock.js')
const storage = require('../../../utils/storage.js')

// 与列表页共用一份「已删除角色」墓碑：后台删除后，本地 MOCK / 列表缓存都不能再把它补回来
const DELETED_KEY = 'gh_deleted_chars'

function readDeleted() {
  try {
    const d = wx.getStorageSync(DELETED_KEY)
    if (d && Array.isArray(d.ids)) return d
  } catch (e) {}
  return { ids: [], names: [] }
}

function isRemoved(id, del) {
  return (del.ids || []).indexOf(String(id)) >= 0
}

function isRemovedChar(c, del) {
  if (!c) return false
  if (isRemoved(c._id, del)) return true
  return !!(c.name && (del.names || []).indexOf(String(c.name)) >= 0)
}

// 合并云端下发的墓碑（或 404 下架响应）到本地，供离线与后续页面复用
function mergeDeleted(res, extraId) {
  try {
    const prev = readDeleted()
    const ids = new Set(prev.ids.concat(
      res && Array.isArray(res.deletedIds) ? res.deletedIds.map(String) : []
    ))
    const names = new Set(prev.names.concat(
      res && Array.isArray(res.deletedNames) ? res.deletedNames.map(String) : []
    ))
    if (extraId) ids.add(String(extraId))
    const d = { ids: Array.from(ids), names: Array.from(names) }
    wx.setStorageSync(DELETED_KEY, d)
    return d
  } catch (e) {
    return readDeleted()
  }
}

function enrichElementCode(item) {
  if (!item) return item
  item.elementCode = util.getElementCode(item.element)
  return item
}

// 云端/本地统一走兜底合并，保证属性、定位等字段必现
function enrichChar(item) {
  return enrichElementCode(util.mergeCharData(item))
}

// 详情页取高清横图：统一交给 util.getHD 处理（图片已迁云存储，fileID 内仍保留路径片段）
function toHd(c) {
  if (c && c.cover) {
    c.cover = util.getHD(c, 'cover')
  }
  return c
}

// ===== 深度攻略（characters.guide 字段，管理员在小程序内编辑维护） =====

// 技能类型中文标签
const SKILL_TYPE_LABELS = {
  basic: '普攻',
  active: '主动技能',
  passive: '被动机制',
  ultimate: '终结技',
  introLink: '入场连携',
  outroLink: '退场连携',
  break: '破韧特性'
}

// 展示前预处理：补技能类型标签、环链星级文本
function decorateGuide(guide) {
  if (!guide) return guide
  if (Array.isArray(guide.skills)) {
    guide.skills.forEach(function (s) {
      s.typeLabel = SKILL_TYPE_LABELS[s.type] || s.type || '技能'
    })
  }
  if (guide.chain && Array.isArray(guide.chain.nodes)) {
    guide.chain.nodes.forEach(function (n) {
      var r = Math.min(3, Math.max(1, Number(n.rating) || 1))
      n.stars = new Array(r + 1).join('★')
    })
  }
  return guide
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
    char: null,
    relatedArticles: [],
    // 任务30：本地收藏状态
    isFav: false,
    // 任务28：全局状态 'loading' | 'error'，空值为正常展示
    status: 'loading',
    version: CONFIG.GAME_VERSION,
    copyright: CONFIG.COPYRIGHT,
    // 深度攻略：技能手风琴当前展开项（-1 全收起）
    guideOpenSkill: 0,
    // 管理员标识（仅控制「编辑攻略」入口显隐，保存时服务端二次校验）
    isAdmin: false
  },

  onLoad(options) {
    // 记录本次加载的 id，供网络异常重试时使用（error 态下 char 为 null）
    this._lastId = options.id
    this.loadCharacter(options.id)
  },

  // 每次进入/返回页面时：静默重拉云端攻略 + 刷新管理员状态
  // （管理员身份在「我的」页通过隐藏入口开通，切回本页需重新校验才能出现编辑入口）
  onShow() {
    this.checkAdmin()
    if (this._needGuideRefresh && this._lastId) {
      this._needGuideRefresh = false
      this.mergeCloudGuide(this._lastId)
    }
  },

  loadCharacter(id) {
    this.setData({ status: 'loading' })
    const del = readDeleted()
    if (isRemoved(id, del)) { this.showRemoved(); return }

    // 即使本地 MOCK 命中，也静默向云端复核一次是否已被后台下架：
    // 用户可能从分享链接直接进来，本地还没有墓碑
    this.verifyDeleted(id)

    // 先从本地数据查找
    let char = MOCK.characters.find(c => c._id === id)
    if (!char) {
      char = MOCK.upPool.find(c => c._id === id)
    }
    if (char && !isRemovedChar(char, del)) {
      // 补充skills
      const fullChar = MOCK.characters.find(c => c.name === char.name && c.gender !== undefined)
      if (fullChar && fullChar.skills) {
        char.skills = fullChar.skills
      }
      this.applyChar(char)
      // 本地 MOCK 命中时角色基础信息不走云端，但深度攻略（guide）只存在云端，需单独拉取合并
      this.mergeCloudGuide(id)
      return
    }
    util.callCloud('login', { action: 'getCharacterDetail', id: id }).then(res => {
      if (res && res.code === 0 && res.data) {
        if (Array.isArray(res.deletedIds)) mergeDeleted(res)
        const remote = res.data.character || res.data
        if (isRemovedChar(remote, readDeleted())) { this.showRemoved(); return }
        this.applyChar(remote)
      } else if (res && res.code === 404 && res.deleted) {
        mergeDeleted(res, id)
        this.showRemoved()
      } else {
        this.applyMock(id)
      }
    }).catch((err) => {
      if (isRemoved(id, readDeleted())) { this.showRemoved(); return }
      // 云端不可用时优先用列表页缓存的角色，仍显示正确的人，而不是别人的资料
      const cached = this.fromListCache(id)
      if (cached) { this.applyChar(cached); return }
      // 任务28：真实网络异常且本地未命中 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err)) {
        this.setData({ status: 'error' })
        return
      }
      this.applyMock(id)
    })
  },

  // 静默复核：云端已下架则立刻切成下架态，并把墓碑记到本地
  verifyDeleted(id) {
    util.callCloud('login', { action: 'getCharacterDetail', id: id }, { silent: true }).then(res => {
      if (res && res.code === 404 && res.deleted) {
        mergeDeleted(res, id)
        this.showRemoved()
      } else if (res && res.code === 0 && Array.isArray(res.deletedIds)) {
        mergeDeleted(res)
      }
    }).catch(() => { /* 云不可用时保持现有展示，不打断用户 */ })
  },

  showRemoved() {
    this.setData({ char: null, status: 'error', relatedArticles: [] })
    wx.showToast({ title: '该角色已下架', icon: 'none' })
  },

  applyChar(char) {
    if (!char) return
    // 「下架复核」是异步的，可能在本函数换图完成后才返回；两处都复查墓碑，
    // 避免已删除角色被异步结果重新画回页面
    if (isRemovedChar(char, readDeleted())) { this.showRemoved(); return }
    if (char.guide) char.guide = decorateGuide(char.guide)
    const enriched = toHd(enrichChar(char))
    // 图片加载优化：详情页大图（hd 161KB）先批量换 https 链接，命中首页已缓存的链接，
    // 避免每次进详情都重新向云存储换链接
    const self = this
    util.resolveCloudUrls([enriched.cover, enriched.portrait, enriched.hd, enriched.spiritCover])
      .then(function (map) {
        if (isRemovedChar(enriched, readDeleted())) { self.showRemoved(); return }
        const out = util.applyResolved(enriched, ['cover', 'portrait', 'hd', 'spiritCover'], map)
        self.setData({
          char: out,
          status: '',
          // 任务30：查询本地收藏状态
          isFav: storage.isFavorite('character', out._id)
        })
        self.loadRelatedArticles(out)
      })
  },

  // 任务28：网络异常重试
  onStatusRetry() {
    this.loadCharacter(this.data.char ? this.data.char._id : this._lastId)
  },

  // 兜底：只按 id 找本地 MOCK / 列表缓存。
  // 绝不回退到 MOCK.characters[0] —— 那会把「查不到」伪装成「归还者」，
  // 后台新建的角色、云端新增角色（如艾丽卡）点进去就会张冠李戴显示别人的资料。
  applyMock(id) {
    const del = readDeleted()
    const local = MOCK.characters.find(c => c._id === id) ||
                  (MOCK.upPool || []).find(c => c._id === id)
    if (local && !isRemovedChar(local, del)) { this.applyChar(local); return }
    const cached = this.fromListCache(id)
    if (cached) { this.applyChar(cached); return }
    if (isRemoved(id, del)) { this.showRemoved(); return }
    this.setData({ char: null, status: 'error' })
    wx.showToast({ title: '角色资料加载失败，点重试再试一次', icon: 'none' })
  },

  // 列表页拿到角色数据后按 id 缓存一份，供详情页云端失败时兜底；已下架的角色不兜底
  fromListCache(id) {
    try {
      const list = wx.getStorageSync('gh_char_list') || []
      const del = readDeleted()
      return list.find(c => c && c._id === id && !isRemovedChar(c, del)) || null
    } catch (e) { return null }
  },

  loadRelatedArticles(char) {
    const related = MOCK.articles.filter(a =>
      a.category === 'character' || a.title.indexOf(char.name) >= 0
    ).slice(0, 3)
    // 历史文章封面可能是包内路径（文件已迁云存储），统一改写成 fileID 避免 404
    this.setData({ relatedArticles: related.map(a => util.normalizeCharImages(a)) })
  },

  // 任务30：收藏/取消收藏角色（本地 storage 增删，云端可用时同步 favorite 云函数）
  toggleFav() {
    const char = this.data.char
    if (!char) return
    const favItem = {
      contentType: 'character',
      contentId: char._id,
      title: char.name,
      cover: char.portrait || char.cover,
      extra: (char.element || '') + '属性 · ' + (char.position || '')
    }
    const nextFav = !this.data.isFav
    // 本地立即生效
    if (nextFav) {
      storage.addFavorite(favItem)
    } else {
      storage.removeFavorite('character', char._id)
    }
    this.setData({ isFav: nextFav })
    wx.showToast({ title: nextFav ? '已收藏' : '已取消收藏', icon: 'none' })
    // 云端同步（失败不影响本地结果）
    if (nextFav) {
      util.callCloud('favorite', {
        action: 'add',
        targetType: 'character',
        targetId: char._id
      }).catch(() => {})
    } else {
      util.callCloud('favorite', {
        action: 'remove',
        targetType: 'character',
        targetId: char._id
      }).catch(() => {})
    }
  },

  goBack() {
    util.safeBack()
  },

  // 云端深度攻略合并：仅补 guide/tagline/positions/images 四个运营维护字段，不动基础信息
  mergeCloudGuide(id) {
    if (isRemoved(id, readDeleted())) return   // 已下架角色不再拉攻略
    util.callCloud('feedback', { action: 'getGuide', id: id }).then(res => {
      if (isRemoved(id, readDeleted())) return   // 异步返回时可能已被标记为下架
      if (res && res.code === 0 && res.data && res.data.guide) {
        const patch = {}
        patch['char.guide'] = decorateGuide(res.data.guide)
        if (res.data.tagline) patch['char.tagline'] = res.data.tagline
        if (res.data.positions && res.data.positions.length) patch['char.positions'] = res.data.positions
        if (res.data.images && res.data.images.length) patch['char.images'] = res.data.images
        this.setData(patch)
      }
    }).catch(() => { /* 云不可用时无深度攻略，静默降级 */ })
  },

  // 管理员静默检测（仅控制编辑入口显隐；保存时 feedback 云函数仍二次校验 isAdmin）
  checkAdmin() {
    util.callCloud('feedback', { action: 'checkAdmin' }).then(res => {
      if (res && res.code === 0 && res.data) {
        if (res.data.openid) console.log('[我的openid]', res.data.openid)
        this.setData({ isAdmin: !!res.data.isAdmin })
      }
    }).catch(() => { /* 云不可用时隐藏管理入口 */ })
  },

  // 管理员：进入深度攻略编辑页
  goEditGuide() {
    const char = this.data.char
    if (!char) return
    this._needGuideRefresh = true
    util.navGuard('guideEdit_' + char._id, () => {
      wx.navigateTo({
        url: '/packageA/pages/guide-editor/index?id=' + char._id +
          '&name=' + encodeURIComponent(char.name || '')
      })
    })
  },

  // 深度攻略技能手风琴：同组只展开一个，点击切换
  toggleSkill(e) {
    const idx = Number(e.currentTarget.dataset.index)
    this.setData({ guideOpenSkill: this.data.guideOpenSkill === idx ? -1 : idx })
  },

  // 图解攻略预览大图（wx.previewImage 原生支持 cloud:// fileID）
  previewCharImg(e) {
    const images = this.data.char.images || []
    if (!images.length) return
    wx.previewImage({
      current: images[Number(e.currentTarget.dataset.index)],
      urls: images
    })
  },

  goArticle(e) {
    const id = e.currentTarget.dataset.id
    util.navGuard('article_' + id, () => wx.navigateTo({ url: '/packageA/pages/article/index?id=' + id }))
  },

  // 快捷按钮：平滑滚动定位到对应内容区（替代之前只弹 toast 的占位实现）
  scrollTo(e) {
    const target = e.currentTarget.dataset.target
    const map = {
      settings: '角色设定', spirit: '契约使灵', skills: '技能一览',
      'g-skills': '技能详解', 'g-chain': '环链', 'g-grow': '养成指南',
      'g-equip': '武器与万相卡', 'g-team': '配队思路'
    }
    const title = map[target] || '内容'
    const query = wx.createSelectorQuery()
    query.select('#' + target).boundingClientRect()
    query.selectViewport().scrollOffset()
    query.exec((res) => {
      const rect = res && res[0]
      const offset = res && res[1]
      if (rect && rect.top !== undefined) {
        wx.pageScrollTo({
          scrollTop: (offset ? offset.scrollTop : 0) + rect.top - 90,
          duration: 400
        })
        wx.showToast({ title: '已定位到：' + title, icon: 'none', duration: 1200 })
      } else {
        wx.showToast({ title: title + ' 暂未开放', icon: 'none' })
      }
    })
  }
})
