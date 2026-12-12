/**
 * 互动地图开关闸口（隔离模块 / fail-open）
 * 归环攻略组小程序
 *
 * 设计要点（改动前请先读，破坏任一条都可能影响线上正式版）：
 *   1. 本模块只做一件事：向 collect-map 的 getMapSwitch 只读接口问一次开关；
 *      不触碰 login.getConfig / getMapRegions / getMapLayers / getMarkers，
 *      不改 app.js、不改任何现有取数/渲染链路。入口页面只在 goMap 点击处
 *      加一层前置检查（放行才 navigateTo），宫格数据与其它交互一律不动。
 *   2. 默认放行（fail-open）：云函数未部署、map_config/switch 不存在、
 *      断网、返回体异常、字段缺失 —— 一律按「开启」处理。
 *      只有云端明确返回 enabled === false 才判定为维护中。
 *   3. 已发布的旧版小程序不含本模块，行为完全不变；只有带上本模块的新版本
 *      才会在入口点击处按后台开关弹窗拦截（不进地图页），地图页内保留维护页兜底。
 *   4. 纯函数 + 依赖注入（callCloud / showModal / navigateTo），
 *      可在 Node 环境下单测，不依赖 wx。
 */
var DEFAULT_NOTICE = '互动地图正在维护中，请稍后再来~'
var SWITCH_FUNCTION = 'collect-map'
var SWITCH_ACTION = 'getMapSwitch'
var MAP_PAGE_URL = '/pages/map/index'

function open(reason) {
  return { enabled: true, notice: DEFAULT_NOTICE, reason: reason }
}

/**
 * 归一化云端返回。
 * 严格判定：只有 res.code===0 且 res.data.enabled===false 才关闭。
 * 任何其它情况（含 enabled 为字符串 'false'、undefined）都放行。
 */
function normalizeSwitch(res) {
  if (!res || res.code !== 0 || !res.data) return open('invalid-response')
  var d = res.data
  if (d.enabled !== false) return open('enabled')
  return {
    enabled: false,
    notice: String(d.notice || DEFAULT_NOTICE).slice(0, 120),
    reason: 'disabled'
  }
}

/** opts = { callCloud }；callCloud 由页面注入，便于 Node 环境单测 */
function fetchMapSwitch(opts) {
  opts = opts || {}
  var callCloud = opts.callCloud
  if (typeof callCloud !== 'function') return Promise.resolve(open('no-callCloud'))
  var p
  try {
    p = callCloud(SWITCH_FUNCTION, { action: SWITCH_ACTION })
  } catch (e) {
    return Promise.resolve(open('call-throw'))
  }
  return Promise.resolve(p)
    .then(normalizeSwitch)
    .catch(function () { return open('rejected') })
}

/**
 * 维护弹窗参数（纯函数，返回参数对象便于断言）。
 * 关闭开关时点地图按钮：只弹窗、不跳页，用户根本进不了地图里面。
 * opts.showModal 可注入以便 Node 单测；默认取 wx.showModal（无 wx 时静默跳过）。
 */
function showMaintenanceModal(notice, opts) {
  opts = opts || {}
  var params = {
    title: '互动地图维护中',
    content: String(notice || DEFAULT_NOTICE).slice(0, 120),
    showCancel: false,
    confirmText: '知道了',
    confirmColor: '#6951FF'
  }
  var showModal = opts.showModal
  if (typeof showModal !== 'function' &&
      typeof wx !== 'undefined' && wx && typeof wx.showModal === 'function') {
    showModal = function (o) { wx.showModal(o) }
  }
  if (typeof showModal === 'function') {
    try { showModal(params) } catch (e) {}
  }
  return params
}

/**
 * 入口守卫：返回 Promise<boolean>，true 表示允许进入地图页。
 * 只有云端明确关闭才弹窗并返回 false；其余（含全部异常）一律放行。
 */
function guardMapEntry(opts) {
  opts = opts || {}
  return fetchMapSwitch(opts)
    .then(function (gate) {
      if (gate.enabled !== false) return true
      showMaintenanceModal(gate.notice, opts)
      return false
    })
    .catch(function () { return true }) // 双保险：任何意外都放行，绝不误拦
}

/**
 * 入口页统一调用：放行才 navigateTo，关闭时只弹窗。
 * opts = { callCloud, navigateTo?, showModal? }；返回 Promise<boolean>（是否已跳转）。
 * 这样 4 个入口页面只需一行，跳转时机集中在闸口内，便于回归验证「关闭时不跳页」。
 */
function enterMapPage(opts) {
  opts = opts || {}
  return guardMapEntry(opts).then(function (allowed) {
    if (!allowed) return false
    var navigateTo = opts.navigateTo
    if (typeof navigateTo !== 'function' &&
        typeof wx !== 'undefined' && wx && typeof wx.navigateTo === 'function') {
      navigateTo = function (o) { wx.navigateTo(o) }
    }
    if (typeof navigateTo !== 'function') return false
    try { navigateTo({ url: MAP_PAGE_URL }) } catch (e) { return false }
    return true
  })
}

module.exports = {
  DEFAULT_NOTICE: DEFAULT_NOTICE,
  SWITCH_FUNCTION: SWITCH_FUNCTION,
  SWITCH_ACTION: SWITCH_ACTION,
  MAP_PAGE_URL: MAP_PAGE_URL,
  normalizeSwitch: normalizeSwitch,
  fetchMapSwitch: fetchMapSwitch,
  showMaintenanceModal: showMaintenanceModal,
  guardMapEntry: guardMapEntry,
  enterMapPage: enterMapPage
}
