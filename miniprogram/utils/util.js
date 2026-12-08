// utils/util.js - 通用工具函数
const CONFIG = require('./config.js')

// 格式化日期
function formatDate(timestamp, fmt) {
  fmt = fmt || 'YYYY-MM-DD'
  const d = new Date(timestamp)
  const map = {
    'YYYY': d.getFullYear(),
    'MM': String(d.getMonth() + 1).padStart(2, '0'),
    'DD': String(d.getDate()).padStart(2, '0'),
    'HH': String(d.getHours()).padStart(2, '0'),
    'mm': String(d.getMinutes()).padStart(2, '0')
  }
  let result = fmt
  for (const k in map) {
    result = result.replace(k, map[k])
  }
  return result
}

// 相对时间
function formatRelativeTime(timestamp) {
  const diff = Date.now() - timestamp
  const min = 60 * 1000
  const hour = 60 * min
  const day = 24 * hour
  if (diff < min) return '刚刚'
  if (diff < hour) return Math.floor(diff / min) + '分钟前'
  if (diff < day) return Math.floor(diff / hour) + '小时前'
  if (diff < 7 * day) return Math.floor(diff / day) + '天前'
  return formatDate(timestamp)
}

// 缓存读取（带版本号和过期时间）
function getCache(key) {
  try {
    const cached = wx.getStorageSync(key + '_' + CONFIG.GAME_VERSION)
    if (!cached || !cached.timestamp) return null
    if (cached.expire > 0 && Date.now() - cached.timestamp > cached.expire) {
      wx.removeStorageSync(key + '_' + CONFIG.GAME_VERSION)
      return null
    }
    return cached.data
  } catch (e) {
    return null
  }
}

// ===== 网络异常统一提示（全局防抖：10 秒内最多提示一次，避免连环 toast）=====
var _lastNetToastAt = 0
function toastNetworkError() {
  var now = Date.now()
  if (now - _lastNetToastAt < 10000) return
  _lastNetToastAt = now
  wx.showToast({ title: '网络异常，请检查网络后重试', icon: 'none', duration: 2500 })
}

// 统一云函数调用（云未初始化时直接降级，页面 catch 后走本地数据）
// reject 规则：
//   - 云未初始化/基础库不支持 → reject(ErrNotInited)，页面静默降级本地数据（开发环境预期行为）
//   - 云环境/云函数不可用（未部署/环境ID错误/appid缺失）→ reject(err 且 err.isCloudUnavailable === true)，
//     页面静默降级本地数据，重试无意义
//   - 真实网络异常（断网/超时/云函数内部异常）→ reject(err 且 err.isNetworkError === true)，
//     全局 toast 提示一次，页面据此展示「网络异常 + 重试」全局状态（status-view）
// opts.silent=true 时不弹全局提示（用于 SWR 静默刷新、track 埋点等后台请求）
function callCloud(name, data, opts) {
  return new Promise((resolve, reject) => {
    let app = null
    try { app = typeof getApp === 'function' ? getApp() : null } catch (e) {}
    const cloudReady = app && app.globalData && app.globalData.cloudReady
    if (!wx.cloud || !cloudReady) {
      var notInited = new Error('云开发未初始化，使用本地数据')
      notInited.isNotInited = true
      reject(notInited)
      return
    }
    wx.cloud.callFunction({
      name: name,
      data: data || {},
      success: function(res) {
        resolve(res.result)
      },
      fail: function(err) {
        console.error('[云函数:' + name + ']', err)
        // 区分两类失败：
        //   - 云环境/云函数不可用（未部署、环境ID错误、模拟器自动化模式下 appid 缺失等）：
        //     重试无意义，标记 isCloudUnavailable，页面静默降级本地数据
        //   - 真实网络异常（断网/超时）：标记 isNetworkError，全局提示 + 页面展示「网络异常 + 重试」
        var msg = (err && err.errMsg) || ''
        if (msg.indexOf('FUNCTION_NOT_FOUND') >= 0 ||
            msg.indexOf('-501000') >= 0 ||
            msg.indexOf('appid missing') >= 0 ||
            msg.indexOf('env check invalid') >= 0 ||
            msg.indexOf('invalid scope') >= 0 ||
            msg.indexOf('-404011') >= 0) {
          err.isCloudUnavailable = true
        } else {
          err.isNetworkError = true
          // 网络请求失败统一提示（全局防抖；静默请求除外）
          if (!(opts && opts.silent)) toastNetworkError()
        }
        reject(err)
      }
    })
  })
}

// 是否为真实网络异常（区别于"云未初始化"与"云环境不可用"的静默降级）
function isNetworkError(err) {
  return !!(err && err.isNetworkError && !err.isCloudUnavailable)
}

// ===== 图片缩略图机制（任务31）=====
// 列表页统一取小图：优先 thumb 字段（云端/数据源提供的压缩图），否则回退原图
function getThumb(item, key) {
  if (!item) return ''
  return item.thumb || item[key || 'cover'] || ''
}

// 详情页统一取高清图：优先 hd 字段，否则按目录约定把主包压缩图映射为分包高清图
// （主包 /images/characters/landscape/xxx.jpg 为压缩小图，分包 /packageA/images/hd-landscape/ 为高清原图）
function getHD(item, key) {
  if (!item) return ''
  var k = key || 'cover'
  if (item.hd) return item.hd
  var url = item[k] || ''
  if (url && url.indexOf('/images/characters/landscape/') === 0) {
    return url.replace('/images/characters/landscape/', '/packageA/images/hd-landscape/')
  }
  return url
}

// 安全返回：从分享卡片直接进入时没有上一页，兜底回首页
function safeBack() {
  try {
    const pages = getCurrentPages()
    if (pages && pages.length > 1) {
      wx.navigateBack({
        fail: function () { wx.switchTab({ url: '/pages/index/index' }) }
      })
    } else {
      wx.switchTab({ url: '/pages/index/index' })
    }
  } catch (e) {
    wx.switchTab({ url: '/pages/index/index' })
  }
}

// 导航防抖：同一目标 600ms 内只响应一次，避免快速连点开多个页面
const _navLock = {}
function navGuard(key, fn) {
  const now = Date.now()
  if (_navLock[key] && now - _navLock[key] < 600) return
  _navLock[key] = now
  fn()
}

// 简单埋点
function track(eventName, params) {
  try {
    const queue = wx.getStorageSync('track_queue') || []
    queue.push({
      event: eventName,
      params: params || {},
      timestamp: Date.now()
    })
    if (queue.length >= 20) {
      const events = queue.splice(0, queue.length)
      wx.setStorageSync('track_queue', queue)
      callCloud('track', { events: events }, { silent: true }).catch(function() {
        // 失败放回队列
        const q = wx.getStorageSync('track_queue') || []
        wx.setStorageSync('track_queue', events.concat(q).slice(0, 20))
      })
    } else {
      wx.setStorageSync('track_queue', queue)
    }
  } catch (e) {}
}

// 角色数据兜底合并：云端 characters 集合字段不全时，用本地 MOCK 补齐
// 修复真机"角色属性/定位看不见"（模拟器走本地 MOCK 显示正常，真机走云库缺字段）
function mergeCharData(remoteChar) {
  if (!remoteChar || typeof remoteChar !== 'object') return remoteChar
  let local = null
  try {
    const MOCK = require('./mock.js')
    local = (MOCK.characters || []).find(c => c._id === remoteChar._id) ||
            (MOCK.characters || []).find(c => c.name === remoteChar.name) ||
            (MOCK.upPool || []).find(c => c._id === remoteChar._id) ||
            (MOCK.upPool || []).find(c => c.name === remoteChar.name)
  } catch (e) {}
  if (!local) return remoteChar
  const FIELDS = ['name', 'nameEn', 'rarity', 'element', 'elementEn', 'faction',
    'position', 'role', 'weapon', 'gender', 'cover', 'portrait',
    'spiritName', 'spiritEn', 'spiritCover', 'desc', 'quote', 'skills']
  const out = {}
  FIELDS.forEach(k => {
    const v = remoteChar[k]
    out[k] = (v !== undefined && v !== null && v !== '') ? v : local[k]
  })
  // 保留远程可能带有的其他字段（如 _id、viewCount 等）
  for (const k in remoteChar) {
    if (!(k in out)) out[k] = remoteChar[k]
  }
  return out
}

// 元素映射（WXSS 不支持中文 class 选择器，统一用英文小写代码）
const ELEMENT_CODE_MAP = {
  '光': 'light',
  '岩': 'geo',
  '冰': 'cryo',
  '暗': 'dark',
  '火': 'fire',
  '水': 'hydro'
}

function getElementCode(element) {
  return (ELEMENT_CODE_MAP[element] || element || '').toString().toLowerCase()
}

// 倒计时计算
module.exports = {
  formatDate: formatDate,
  formatRelativeTime: formatRelativeTime,
  getCache: getCache,
  callCloud: callCloud,
  isNetworkError: isNetworkError,
  getThumb: getThumb,
  getHD: getHD,
  track: track,
  safeBack: safeBack,
  navGuard: navGuard,
  getElementCode: getElementCode,
  ELEMENT_CODE_MAP: ELEMENT_CODE_MAP,
  mergeCharData: mergeCharData
}
