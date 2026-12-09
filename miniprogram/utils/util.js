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

// 详情页统一取高清图：优先 hd 字段，否则按路径约定把横版图换成高清目录
// 图片已迁云存储，fileID 形如 cloud://env.bucket/images/characters/landscape/x.jpg
// 仍保留原路径片段，所以只需把目录段换掉即可命中高清图，无需额外存 hd 字段
function getHD(item, key) {
  if (!item) return ''
  var k = key || 'cover'
  if (item.hd) return item.hd
  var url = item[k] || ''
  if (url && url.indexOf('/images/characters/landscape/') >= 0) {
    return url.replace('/images/characters/landscape/', '/images/hd-landscape/')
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
  if (!local) return normalizeCharImages(remoteChar)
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
  // 兜底：旧数据里的包内路径统一改成云 fileID
  return normalizeCharImages(out)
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

// ===== 图片路径归一化（迁移云存储后的兜底）=====
// 图片已整体搬到云存储，包内不再保留副本。但历史数据/旧缓存里可能还留着
// "/images/xxx.jpg" 这类包内绝对路径，渲染层会去 __pageframe__ 里找文件从而 404。
// 这里统一改写成 fileID；已经是 cloud:// 的原样返回，天然幂等。
var CLOUD_FILE_PREFIX = 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/'
// 这些目录下的图仍留在包内，不做改写（体积小、要求离线可用、或本来就是兜底图）
// 其余 /images/...、/packageA/images/... 一律视为「已迁到云存储的旧路径」，改写成 fileID
var LOCAL_ONLY_IMAGES = { '/images/bg/empty-art.png': 1, '/images/logo/logo.png': 1 }
var LOCAL_ONLY_DIRS = ['/images/tab/', '/images/logo/', '/images/bg/', '/images/icons/', '/images/local/']

function isLocalOnlyImage(v) {
  if (LOCAL_ONLY_IMAGES[v]) return true
  for (var i = 0; i < LOCAL_ONLY_DIRS.length; i++) {
    if (v.indexOf(LOCAL_ONLY_DIRS[i]) === 0) return true
  }
  return false
}

function toCloudPath(v) {
  if (typeof v !== 'string' || !v) return v
  if (isLocalOnlyImage(v)) return v
  if (v.indexOf('/packageA/images/') === 0) return CLOUD_FILE_PREFIX + v.slice('/packageA/'.length)
  if (v.indexOf('/images/') === 0) return CLOUD_FILE_PREFIX + v.slice(1)
  return v
}

var CHAR_IMG_FIELDS = ['cover', 'portrait', 'hd', 'thumb', 'spiritCover']

function normalizeCharImages(obj) {
  if (!obj || typeof obj !== 'object') return obj
  var out = null
  for (var i = 0; i < CHAR_IMG_FIELDS.length; i++) {
    var k = CHAR_IMG_FIELDS[i]
    var v = obj[k]
    if (typeof v !== 'string' || !v) continue
    var nv = toCloudPath(v)
    if (nv !== v) {
      if (!out) out = Object.assign({}, obj)
      out[k] = nv
    }
  }
  return out || obj
}

// ===== 云存储图片加载优化 =====
// <image src="cloud://..."> 每张图都要单独向云存储换一次临时链接，首屏十几张图就是十几次请求。
// 这里一次性批量换取（单次上限 50），并把 https 链接缓存 100 分钟：
//   · 首屏只多一次请求，其余图片并行下载
//   · 同一张图在角色页/详情页复用同一个 https 链接，直接命中 HTTP 缓存
//   · 拿不到链接时保留原 fileID，<image> 依旧能正常渲染，不影响兜底
var _cloudUrlCache = {}
var _cloudUrlLoaded = false
var CLOUD_URL_TTL = 100 * 60 * 1000
var CLOUD_URL_KEY = '__cloud_url_cache'

// 【重要】是否把 fileID 预先换成 https 临时链接再渲染。
// 关掉的原因：临时链接带签名，有效期约 2 小时且无法续期。页面停留超过有效期后，
// data 里缓存的链接全部 403（控制台刷屏 Failed to load image ... tcb.qcloud.la），
// 图片整片变占位。而 <image src="cloud://..."> 由基础库在每次加载时自行换链接，
// 永远是新的，反而更稳。所以渲染统一走 fileID，只有 previewImage / 保存相册
// 这类必须要 https 的场景才临时换取（见 pv 页的 resolveUrls）。
var ENABLE_TEMP_URL = false

// 冷启动时先把上次缓存的链接读回来（未过期就直接用），省掉一次换链接往返
function loadCloudUrlCache() {
  if (_cloudUrlLoaded) return
  _cloudUrlLoaded = true
  try {
    var saved = wx.getStorageSync(CLOUD_URL_KEY)
    if (saved && typeof saved === 'object') {
      var now = Date.now()
      Object.keys(saved).forEach(function (id) {
        var c = saved[id]
        if (c && c.url && c.exp > now) _cloudUrlCache[id] = c
      })
    }
  } catch (e) {}
}

function saveCloudUrlCache() {
  try {
    var ids = Object.keys(_cloudUrlCache)
    if (ids.length > 200) ids = ids.slice(ids.length - 200)
    var out = {}
    var now = Date.now()
    ids.forEach(function (id) {
      var c = _cloudUrlCache[id]
      if (c && c.exp > now) out[id] = c
    })
    wx.setStorageSync(CLOUD_URL_KEY, out)
  } catch (e) {}
}

function resolveCloudUrls(fileIDs) {
  // 见 ENABLE_TEMP_URL 注释：渲染一律用 fileID，返回空映射即表示「不替换」
  if (!ENABLE_TEMP_URL) return Promise.resolve({})
  loadCloudUrlCache()
  var uniq = []
  ;(fileIDs || []).forEach(function (v) {
    if (typeof v === 'string' && v.indexOf('cloud://') === 0 && uniq.indexOf(v) < 0) uniq.push(v)
  })
  var map = {}
  if (!uniq.length) return Promise.resolve(map)
  if (typeof wx === 'undefined' || !wx.cloud) return Promise.resolve(map)
  var now = Date.now()
  var need = []
  uniq.forEach(function (id) {
    var c = _cloudUrlCache[id]
    if (c && c.exp > now) map[id] = c.url
    else need.push(id)
  })
  if (!need.length) return Promise.resolve(map)
  var chunks = []
  for (var i = 0; i < need.length; i += 40) chunks.push(need.slice(i, i + 40))
  var tasks = chunks.map(function (chunk) {
    return wx.cloud.getTempFileURL({ fileList: chunk }).then(function (res) {
      ;(res.fileList || []).forEach(function (f) {
        if (f.status === 0 && f.tempFileURL) {
          map[f.fileID] = f.tempFileURL
          _cloudUrlCache[f.fileID] = { url: f.tempFileURL, exp: Date.now() + CLOUD_URL_TTL }
        }
      })
    }).catch(function () {})
  })
  return Promise.all(tasks).then(function () {
    saveCloudUrlCache()
    return map
  })
}

// 用 resolve 结果替换对象里的图片字段；没拿到链接就原样保留
function applyResolved(obj, fields, map) {
  if (!obj || !map) return obj
  var out = null
  fields.forEach(function (k) {
    var v = obj[k]
    if (typeof v === 'string' && map[v]) {
      if (!out) out = Object.assign({}, obj)
      out[k] = map[v]
    }
  })
  return out || obj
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
  mergeCharData: mergeCharData,
  toCloudPath: toCloudPath,
  normalizeCharImages: normalizeCharImages,
  resolveCloudUrls: resolveCloudUrls,
  applyResolved: applyResolved
}
