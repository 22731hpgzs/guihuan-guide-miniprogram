// pages/article/index.js - 攻略详情（真实浏览量/点赞系统）
const util = require('../../../utils/util.js')
const CONFIG = require('../../../utils/config.js')
const MOCK = require('../../../utils/mock.js')
const storage = require('../../../utils/storage.js')
// 互动地图开关闸口：独立隔离模块，入口处前置检查，默认放行
const MAP_GATE = require('../../../utils/map-gate.js')

// 本地兜底读写：仅在云函数不可用时使用（记录本机真实行为）
function getLocalStats(id) {
  try {
    return wx.getStorageSync('article_stats_' + id) || { liked: false, likeCount: 0, viewCount: 0 }
  } catch (e) {
    return { liked: false, likeCount: 0, viewCount: 0 }
  }
}
function setLocalStats(id, stats) {
  try { wx.setStorageSync('article_stats_' + id, stats) } catch (e) {}
}

Page({
  data: {
    article: null,
    timeText: '',
    isFav: false,
    // 任务28：全局状态 'loading' | 'error'，空值为正常展示
    status: 'loading',
    isLiked: false,
    likeCount: 0,
    spoilerConfirmed: false,
    shareVisible: false,
    version: CONFIG.GAME_VERSION,
    mockContent: '本文内容持续更新中，请关注官方渠道获取最新信息。'
  },

  onLoad(options) {
    this.articleId = options.id
    this.loadArticle(options.id)
  },

  loadArticle(id) {
    this.setData({ status: 'loading' })
    util.callCloud('login', { action: 'getArticleDetail', id: id }).then(res => {
      if (res && res.code === 0 && res.data && res.data.article) {
        this.setData({
          article: res.data.article,
          timeText: util.formatRelativeTime(res.data.article.publishTime),
          likeCount: res.data.article.likeCount || 0,  // 真实点赞总数（云端累计）
          isLiked: !!res.data.liked,                    // 当前用户真实点赞状态
          isFav: storage.isFavorite('article', id),     // 任务30：本地收藏状态
          status: ''
        })
      } else {
        this.applyMock(id)
      }
    }).catch((err) => {
      // 任务28：真实网络异常且本地未命中 → 网络异常态（含重试按钮）
      if (util.isNetworkError(err) && !MOCK.articles.find(a => a._id === id)) {
        this.setData({ status: 'error' })
        return
      }
      this.applyMock(id)
    })
  },

  // 任务28：网络异常重试
  onStatusRetry() {
    this.loadArticle(this.articleId)
  },

  // 云端不可用时的本地兜底：只显示本机的真实行为数据，无预存假数据
  applyMock(id) {
    const article = MOCK.articles.find(a => a._id === id)
    // 文章不存在（内容已下线或旧链接失效）时不渲染，避免空数据崩溃
    if (!article) {
      this.setData({ article: null })
      wx.showToast({ title: '该攻略不存在或已下线', icon: 'none' })
      setTimeout(() => util.safeBack(), 1500)
      return
    }
    const stats = getLocalStats(article._id)
    // 记录一次本机真实浏览
    stats.viewCount += 1
    setLocalStats(article._id, stats)
    this.setData({
      article: article,
      timeText: util.formatRelativeTime(article.publishTime),
      likeCount: stats.likeCount,
      isLiked: stats.liked,
      isFav: storage.isFavorite('article', article._id),  // 任务30：本地收藏状态
      status: '',
      mockContent: article.content || '本文内容持续更新中，请关注官方渠道获取最新信息。'
    })
  },

  confirmSpoiler() {
    this.setData({ spoilerConfirmed: true })
  },

  // 正文配图预览大图（wx.previewImage 原生支持 cloud:// fileID）
  previewArticleImg(e) {
    const images = this.data.article.images || []
    if (!images.length) return
    wx.previewImage({
      current: images[Number(e.currentTarget.dataset.index)],
      urls: images
    })
  },

  // 任务30：收藏改为本地 storage 增删（云端可用时异步同步）
  toggleFav() {
    const article = this.data.article
    if (!article) return
    const nextFav = !this.data.isFav
    if (nextFav) {
      storage.addFavorite({
        contentType: 'article',
        contentId: article._id,
        title: article.title,
        cover: article.cover || '',
        extra: article.author || ''
      })
      wx.showToast({ title: '已收藏', icon: 'success' })
      util.callCloud('favorite', { action: 'add', targetType: 'article', targetId: article._id }).catch(() => {})
    } else {
      storage.removeFavorite('article', article._id)
      wx.showToast({ title: '已取消收藏', icon: 'none' })
      util.callCloud('favorite', { action: 'remove', targetType: 'article', targetId: article._id }).catch(() => {})
    }
    this.setData({ isFav: nextFav })
  },

  // 点赞：云端真实累计（每用户每篇仅一次），失败则记录本机行为
  toggleLike() {
    const id = this.data.article._id
    const nextLiked = !this.data.isLiked

    util.callCloud('login', { action: 'toggleArticleLike', id: id }).then(res => {
      if (res && res.code === 0) {
        // 以云端返回的真实状态为准重新拉取计数
        this.loadArticle(id)
        wx.showToast({ title: res.data.liked ? '已点赞' : '已取消点赞', icon: 'none' })
      } else {
        this.localLike(id, nextLiked)
      }
    }).catch(() => {
      this.localLike(id, nextLiked)
    })
  },

  localLike(id, liked) {
    const stats = getLocalStats(id)
    stats.liked = liked
    stats.likeCount = Math.max(0, stats.likeCount + (liked ? 1 : -1))
    setLocalStats(id, stats)
    this.setData({ isLiked: liked, likeCount: stats.likeCount })
    wx.showToast({ title: liked ? '已点赞' : '已取消点赞', icon: 'none' })
  },

  showShare() {
    this.setData({ shareVisible: true })
  },

  closeShare() {
    this.setData({ shareVisible: false })
  },

  // 关联互动地图：后台开关关闭时点此只弹窗、不跳页
  goMap() {
    MAP_GATE.enterMapPage({ callCloud: util.callCloud })
  },

  goBack() {
    util.safeBack()
  },

  onShareAppMessage() {
    return {
      title: this.data.article.title,
      path: '/packageA/pages/article/index?id=' + this.data.article._id
    }
  },

  // 生成分享海报（云函数绘制，前端无 canvas 高危逻辑；previewImage 展示，不申请相册权限）
  makePoster() {
    var article = this.data.article
    if (!article) return
    var cloudReady = !!(wx.cloud && getApp().globalData.cloudReady)
    if (!cloudReady) {
      wx.showToast({ title: '当前环境不支持生成海报', icon: 'none' })
      return
    }
    wx.showLoading({ title: '海报生成中…' })
    util.callCloud('poster', {
      type: 'article',
      contentId: article._id,
      title: article.title || '归环攻略组',
      subtitle: (article.summary || '').slice(0, 40),
      coverImage: article.cover || '',
      page: 'packageA/pages/article/index'
    }).then(function (res) {
      wx.hideLoading()
      if (res && res.code === 0 && res.data && res.data.url) {
        // 预览大图，用户长按即可转发/保存（无需申请相册写入权限）
        wx.previewImage({ urls: [res.data.url] })
      } else {
        wx.showToast({ title: (res && res.msg) || '海报生成失败', icon: 'none' })
      }
    }).catch(function () {
      wx.hideLoading()
      wx.showToast({ title: '海报生成失败，请稍后重试', icon: 'none' })
    })
  }
})
