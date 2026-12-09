// packageA/pages/favorites/index.js - 我的收藏（二级页面，完整增删查）
var util = require('../../../utils/util.js')
var storage = require('../../../utils/storage.js')

// 默认封面占位图（文章类收藏可能无封面）
var DEFAULT_COVER = '/images/bg/empty-art.png'

// 类型映射
var TYPE_MAP = { character: '角色', article: '攻略', spirit: '使灵' }

Page({
  data: {
    // 原始收藏列表
    rawList: [],
    // 经筛选+搜索后的展示列表
    list: [],
    // 类型筛选：'' = 全部
    activeType: '',
    // 类型 tab 配置
    tabs: [
      { key: '', label: '全部' },
      { key: 'character', label: '角色' },
      { key: 'article', label: '攻略' },
      { key: 'spirit', label: '使灵' }
    ],
    // 搜索关键词
    keyword: '',
    // 收藏总数
    totalCount: 0,
    // 是否有筛选条件
    hasFilter: false,
    // 通用状态
    status: ''
  },

  onLoad() {
    this.loadFavorites()
  },

  onShow() {
    // 从详情页返回时刷新（可能在那里增删了收藏）
    this.loadFavorites()
  },

  onPullDownRefresh() {
    this.loadFavorites()
    setTimeout(function () { wx.stopPullDownRefresh() }, 500)
  },

  // ===== 数据加载 =====

  loadFavorites() {
    var list = storage.getFavorites().slice().reverse()
    // 为每条生成唯一 key + 兜底空封面
    list.forEach(function (f) {
      f.key = f.contentType + '_' + f.contentId
      if (!f.cover) f.cover = DEFAULT_COVER
      // 早期收藏记录里存的是包内图片路径（文件已迁云存储），统一改写成 fileID 避免 404
      f.cover = util.toCloudPath(f.cover)
      // 格式化收藏时间
      if (f.time) {
        var dt = new Date(f.time)
        f.timeText = (dt.getMonth() + 1) + '月' + dt.getDate() + '日收藏'
      } else {
        f.timeText = ''
      }
    })
    this.data.rawList = list
    this.setData({ totalCount: list.length })
    this.applyFilter()
  },

  // 筛选+搜索 → 生成展示列表
  applyFilter() {
    var raw = this.data.rawList
    var type = this.data.activeType
    var kw = this.data.keyword.trim().toLowerCase()

    var filtered = raw.filter(function (f) {
      if (type && f.contentType !== type) return false
      if (kw) {
        var title = (f.title || '').toLowerCase()
        var extra = (f.extra || '').toLowerCase()
        if (title.indexOf(kw) === -1 && extra.indexOf(kw) === -1) return false
      }
      return true
    })

    this.setData({
      list: filtered,
      hasFilter: !!(type || kw),
      status: filtered.length > 0 ? '' : (raw.length > 0 ? 'filtered' : 'empty')
    })
  },

  // ===== 交互 =====

  // 切换类型 tab
  onTabTap(e) {
    var key = e.currentTarget.dataset.key
    if (key === this.data.activeType) return
    this.setData({ activeType: key })
    this.applyFilter()
  },

  // 搜索输入
  onSearchInput(e) {
    this.setData({ keyword: e.detail.value })
    this.applyFilter()
  },

  // 清空搜索
  onClearKeyword() {
    this.setData({ keyword: '' })
    this.applyFilter()
  },

  // 点击收藏项 → 跳转详情
  goDetail(e) {
    var type = e.currentTarget.dataset.type
    var id = e.currentTarget.dataset.id
    var url = ''
    if (type === 'character') {
      url = '/packageA/pages/role-detail/index?id=' + id
    } else if (type === 'article') {
      url = '/packageA/pages/article/index?id=' + id
    } else if (type === 'spirit') {
      url = '/packageA/pages/role-detail/index?id=' + id
    } else {
      wx.showToast({ title: '暂不支持查看', icon: 'none' })
      return
    }
    if (url) {
      util.navGuard('fav_' + id, function () { wx.navigateTo({ url: url }) })
    }
  },

  // 取消单个收藏（带二次确认）
  removeFavorite(e) {
    var type = e.currentTarget.dataset.type
    var id = e.currentTarget.dataset.id
    var title = e.currentTarget.dataset.title || '这条内容'
    var self = this
    wx.showModal({
      title: '取消收藏',
      content: '确定取消收藏「' + title + '」吗？',
      confirmColor: '#E05252',
      success: function (res) {
        if (!res.confirm) return
        storage.removeFavorite(type, id)
        self.loadFavorites()
        wx.showToast({ title: '已取消收藏', icon: 'none' })
      }
    })
  },

  // 清空全部收藏（带二次确认）
  clearAll() {
    if (this.data.totalCount === 0) {
      wx.showToast({ title: '暂无收藏', icon: 'none' })
      return
    }
    var self = this
    wx.showModal({
      title: '清空收藏',
      content: '将删除全部 ' + self.data.totalCount + ' 条收藏，此操作不可撤销，确定继续吗？',
      confirmColor: '#E05252',
      success: function (res) {
        if (!res.confirm) return
        try {
          wx.removeStorageSync(storage.KEYS.FAVORITES)
        } catch (err) {
          // 静默降级
        }
        self.loadFavorites()
        wx.showToast({ title: '已清空全部收藏', icon: 'none' })
      }
    })
  },

  // 封面图加载失败 → 回退默认占位图
  onImageError(e) {
    var idx = e.currentTarget.dataset.idx
    if (idx === undefined || idx === null) return
    var key = 'list[' + idx + '].cover'
    var patch = {}
    patch[key] = DEFAULT_COVER
    this.setData(patch)
  },

  // 返回
  goBack() {
    util.safeBack()
  }
})
