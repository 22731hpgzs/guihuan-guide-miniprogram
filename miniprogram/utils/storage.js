// utils/storage.js - 本地缓存模块（任务30）
// 三类缓存：
//   1. 列表页筛选条件 —— 重新进入页面时自动恢复
//   2. 收藏记录 —— 支持增删与查询（云端可用时由 favorite 云函数同步，本地始终兜底）
//   3. 活动日历数据 —— 10分钟有效期，过期先展示旧数据再后台刷新（减少云函数调用）

// ===== Storage Key 约定 =====
var KEYS = {
  FILTER_PREFIX: 'filter_',        // filter_role / filter_guide / ...
  FAVORITES: 'local_favorites',    // 本地收藏列表
  ACTIVITIES: 'activity_cache',   // 活动日历缓存（含 TTL）
  OFFICIAL_NEWS: 'official_news_cache', // 官方动态缓存（首页公告横幅用）
  GLASS_TABBAR: 'glass_tabbar',   // 液态玻璃底栏开关（true 开 / false 关）
  GLASS_LEVEL: 'glass_level'      // 玻璃透明度档位 'high' | 'mid' | 'low'
}

// 活动缓存有效期：10 分钟（过期后进入页面前台仍可先展示旧数据，同时后台拉新）
var ACTIVITY_TTL = 10 * 60 * 1000

// 清理已下线功能（上次浏览角色）遗留的历史缓存
try { wx.removeStorageSync('last_viewed_char') } catch (e) {}

function safeGet(key) {
  try { return wx.getStorageSync(key) } catch (e) { return null }
}
function safeSet(key, val) {
  try { wx.setStorageSync(key, val) } catch (e) {}
}

// ================= 1. 筛选条件缓存 =================

/**
 * 读取列表页筛选条件（重新进入时自动恢复）
 * @param {string} page 页面标识，如 'role'、'guide'
 * @returns {object|null} 上次保存的筛选条件
 */
function getFilter(page) {
  var saved = safeGet(KEYS.FILTER_PREFIX + page)
  return saved && typeof saved === 'object' ? saved : null
}

/**
 * 保存列表页筛选条件
 * @param {string} page 页面标识
 * @param {object} filters 筛选条件，如 { rarity: 5, element: '暗', keyword: '' }
 */
function setFilter(page, filters) {
  if (!filters || typeof filters !== 'object') return
  safeSet(KEYS.FILTER_PREFIX + page, {
    filters: filters,
    savedAt: Date.now()
  })
}

/** 清空某页筛选条件缓存 */
function clearFilter(page) {
  try { wx.removeStorageSync(KEYS.FILTER_PREFIX + page) } catch (e) {}
}

// ================= 2. 收藏记录缓存（增删查） =================

/**
 * 获取本地收藏列表
 * @returns {Array} [{ contentType, contentId, title, cover, extra, time }]
 */
function getFavorites() {
  var list = safeGet(KEYS.FAVORITES)
  return Array.isArray(list) ? list : []
}

/**
 * 查询是否已收藏
 * @param {string} type 内容类型：'character' | 'article' | 'spirit' | ...
 * @param {string} id 内容 _id
 */
function isFavorite(type, id) {
  if (!type || !id) return false
  return getFavorites().some(function (f) {
    return f.contentType === type && f.contentId === id
  })
}

/**
 * 添加收藏（已存在则忽略）
 * @param {object} item { contentType, contentId, title, cover, extra }
 * @returns {boolean} 是否新增成功
 */
function addFavorite(item) {
  if (!item || !item.contentType || !item.contentId) return false
  var list = getFavorites()
  if (isFavorite(item.contentType, item.contentId)) return false
  list.push({
    contentType: item.contentType,
    contentId: item.contentId,
    title: item.title || '',
    cover: item.cover || '',
    extra: item.extra || '',
    time: Date.now()
  })
  safeSet(KEYS.FAVORITES, list)
  return true
}

/**
 * 移除收藏
 * @param {string} type 内容类型
 * @param {string} id 内容 _id
 * @returns {boolean} 是否移除成功
 */
function removeFavorite(type, id) {
  var list = getFavorites()
  var next = list.filter(function (f) {
    return !(f.contentType === type && f.contentId === id)
  })
  if (next.length === list.length) return false
  safeSet(KEYS.FAVORITES, next)
  return true
}

/**
 * 切换收藏状态
 * @returns {boolean} 切换后的收藏状态（true = 已收藏）
 */
function toggleFavorite(item) {
  if (!item || !item.contentType || !item.contentId) return false
  if (isFavorite(item.contentType, item.contentId)) {
    removeFavorite(item.contentType, item.contentId)
    return false
  }
  addFavorite(item)
  return true
}

/** 收藏总数 */
function favoriteCount() {
  return getFavorites().length
}

// ================= 3. 活动日历缓存（带有效期） =================

/**
 * 读取活动缓存
 * 刷新策略（活动日历页 onLoad 调用）：
 *   - fresh=true  → 直接使用，不请求云函数
 *   - fresh=false → 先用旧数据渲染，同时后台拉取最新数据覆盖
 *   - null        → 无缓存，走云函数加载
 * @returns {object|null} { list, savedAt, fresh }
 */
function getActivityCache() {
  var saved = safeGet(KEYS.ACTIVITIES)
  if (!saved || !Array.isArray(saved.list)) return null
  var fresh = Date.now() - (saved.savedAt || 0) < ACTIVITY_TTL
  return {
    list: saved.list,
    savedAt: saved.savedAt || 0,
    fresh: fresh
  }
}

/**
 * 写入活动缓存（云函数拉取成功后调用）
 * @param {Array} list 活动列表（保持云端原始结构）
 */
function setActivityCache(list) {
  if (!Array.isArray(list)) return
  safeSet(KEYS.ACTIVITIES, { list: list, savedAt: Date.now() })
}

/** 清空活动缓存（下拉/手动强制刷新前可调用） */
function clearActivityCache() {
  try { wx.removeStorageSync(KEYS.ACTIVITIES) } catch (e) {}
}

// ================= 3.1 官方动态缓存（首页公告横幅） =================
// 用途：首页顶部横幅展示最新官方动态，冷启动时先用缓存秒开，再后台拉新。
// 有效期与活动缓存一致（10 分钟），仅作为首屏兜底，不阻塞实时刷新。

/**
 * 读取官方动态缓存
 * @returns {Object|null} { list, savedAt, fresh }
 */
function getOfficialNewsCache() {
  var saved = safeGet(KEYS.OFFICIAL_NEWS)
  if (!saved || !Array.isArray(saved.list)) return null
  var fresh = Date.now() - (saved.savedAt || 0) < ACTIVITY_TTL
  return {
    list: saved.list,
    savedAt: saved.savedAt || 0,
    fresh: fresh
  }
}

/**
 * 写入官方动态缓存
 * @param {Array} list 官方动态列表（保持云端原始结构）
 */
function setOfficialNewsCache(list) {
  if (!Array.isArray(list)) return
  // 只缓存官方同步条目，避免把人工精选资讯也塞进来（体积与语义都不合适）。
  // 同时只保留首页横幅真正需要的字段：云端 news 文档带 summary（120 字）与
  // officialUrl，全量缓存会逼近单 key 1MB 上限，这里做瘦身。
  var officialOnly = list.filter(function (n) {
    return n && n.autoSync === true
  }).map(function (n) {
    return {
      _id: n._id,
      title: n.title,
      publishTime: n.publishTime,
      officialSyncTime: n.officialSyncTime,
      status: n.status,
      autoSync: n.autoSync
    }
  })
  safeSet(KEYS.OFFICIAL_NEWS, { list: officialOnly, savedAt: Date.now() })
}

/** 清空官方动态缓存 */
function clearOfficialNewsCache() {
  try { wx.removeStorageSync(KEYS.OFFICIAL_NEWS) } catch (e) {}
}

// ================= 4. 隐私协议授权状态 =================

// 状态机：none（首次未选择）→ agreed（同意）/ rejected（拒绝，仍可浏览，仅反馈不可用）
// 注意：key 与 privacy-popup 组件共用，协议重大变更时必须升级版本号（改 key 即可让老用户重新授权）。
// v1 = 2026-08-24 首版；v2 = 2026-12-10 修订（如实说明订阅 OpenID、基础服务清单、用户权利）。
var PRIVACY_KEY = 'privacy_agreed_v2'

/**
 * 获取隐私协议授权状态
 * @returns {string} 'agreed' | 'rejected' | 'none'
 */
function getPrivacyStatus() {
  var saved = safeGet(PRIVACY_KEY)
  if (saved && saved.agreedAt) return 'agreed'
  if (saved && saved.rejected) return 'rejected'
  return 'none'
}

/** 记录用户同意（弹窗点同意 / 协议页补点同意） */
function setPrivacyAgreed() {
  safeSet(PRIVACY_KEY, { agreedAt: Date.now(), version: 2 })
}

/** 记录用户拒绝（仍可浏览全部攻略，仅反馈提交置灰） */
function setPrivacyRejected() {
  safeSet(PRIVACY_KEY, { rejected: true, rejectedAt: Date.now(), version: 2 })
}

/** 是否允许提交反馈（拒绝隐私政策后反馈功能置灰） */
function canSubmitFeedback() {
  return getPrivacyStatus() !== 'rejected'
}

// ================= 5. 液态玻璃底栏设置 =================

/**
 * 是否开启液态玻璃底栏（默认关）
 * @returns {boolean}
 */
function getGlassTabbar() {
  var v = safeGet(KEYS.GLASS_TABBAR)
  return v === true ? true : false
}

/** 设置液态玻璃底栏开关 */
function setGlassTabbar(on) {
  safeSet(KEYS.GLASS_TABBAR, on === true)
}

/**
 * 玻璃透明度档位：'high'（高透明）/ 'mid'（默认）/ 'low'（偏实）
 * @returns {string}
 */
function getGlassLevel() {
  var v = safeGet(KEYS.GLASS_LEVEL)
  return v === 'high' || v === 'low' ? v : 'mid'
}

/** 设置玻璃透明度档位 */
function setGlassLevel(level) {
  if (level !== 'high' && level !== 'mid' && level !== 'low') return
  safeSet(KEYS.GLASS_LEVEL, level)
}

module.exports = {
  KEYS: KEYS,
  getFilter: getFilter,
  setFilter: setFilter,
  clearFilter: clearFilter,
  getFavorites: getFavorites,
  isFavorite: isFavorite,
  addFavorite: addFavorite,
  removeFavorite: removeFavorite,
  toggleFavorite: toggleFavorite,
  favoriteCount: favoriteCount,
  getActivityCache: getActivityCache,
  setActivityCache: setActivityCache,
  clearActivityCache: clearActivityCache,
  getOfficialNewsCache: getOfficialNewsCache,
  setOfficialNewsCache: setOfficialNewsCache,
  clearOfficialNewsCache: clearOfficialNewsCache,
  getPrivacyStatus: getPrivacyStatus,
  setPrivacyAgreed: setPrivacyAgreed,
  setPrivacyRejected: setPrivacyRejected,
  canSubmitFeedback: canSubmitFeedback,
  getGlassTabbar: getGlassTabbar,
  setGlassTabbar: setGlassTabbar,
  getGlassLevel: getGlassLevel,
  setGlassLevel: setGlassLevel
}
