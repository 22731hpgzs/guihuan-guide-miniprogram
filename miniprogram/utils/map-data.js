/**
 * utils/map-data.js
 * 互动地图：数据契约 + 示意数据 + 统一取数入口（基础版）
 *
 * ── 坐标系（重要）──────────────────────────────────────────────
 * 小程序端统一使用 0..512 归一化世界坐标（WORLD_UNITS = 512）：
 *   screenX = x / 512 * TILE_SIZE * 2^zoom + offsetX
 *   screenY = y / 512 * TILE_SIZE * 2^zoom + offsetY
 *
 * 后台 admin/marker-admin.html 导出的是「底图像素坐标」（worldWidth 默认 4096），
 * 经 normalizeMarker() 按 region.sourceWorldSize 换算后才能正确落位。
 * 规则：region 声明了 sourceWorldSize → 按像素坐标归一化；否则视为已归一化。
 * 后台 CSV 附带的 lon/lat 仅为参考值，小程序端不参与渲染。
 *
 * ── 数据来源 ──────────────────────────────────────────────────
 * fetchMapData()：云函数优先（map_regions / map_layers / map_markers），
 * 三路数据任一为空或调用失败时整体降级到本地示意数据，避免「半云端半示意」混用。
 *
 * ⚠ 示意数据只为跑通交互链路，全部标注 demo:true，页面会显式提示，
 *   不得当作正式攻略内容对外发布（这正是上一版把地图下线的原因）。
 */

var WORLD_UNITS = 512
var DEFAULT_SOURCE_WORLD_SIZE = 4096

/* ============ 示意区域 ============
 * image: ''          → 绘制示意网格（基础版，零新增包体素材）
 * image: '/images/map/xxx.png' 或 'cloud://...' → 加载真实底图
 * sourceWorldSize    → 后台导出坐标的像素基准；不填表示点位已是 0..512 坐标
 */
var DEMO_REGIONS = [
  {
    _id: 'r_demo',
    regionId: 'demo',
    name: '初始之地 · 示意图',
    version: '基础版',
    worldSize: WORLD_UNITS,
    image: '',
    sourceWorldSize: 0,
    demo: true
  }
]

/* ============ 示意图层 ============ */
var DEMO_LAYERS = [
  { _id: 'l_resource', name: '采集物', icon: '✦', color: '#5AE6FF', defaultVisible: true },
  { _id: 'l_chest', name: '宝箱', icon: '▣', color: '#E6D088', defaultVisible: true },
  { _id: 'l_boss', name: '强敌', icon: '⚔', color: '#FF6B6B', defaultVisible: true },
  { _id: 'l_npc', name: 'NPC', icon: '◉', color: '#A78BFA', defaultVisible: false }
]

/* ============ 示意点位（0..512 归一化坐标） ============
 * 字段与 cloudfunctions/marker-import 的 CSV 保持一致，便于后续平替。
 * status:published 才会渲染；deprecated 用于验证过滤逻辑。
 */
var DEMO_MARKERS = [
  { _id: 'm01', regionId: 'demo', layerId: 'l_resource', x: 96, y: 128, title: '星屑矿脉', desc: '示意点位：可采集的星屑矿石，用于武器强化。', isSpoiler: false, status: 'published' },
  { _id: 'm02', regionId: 'demo', layerId: 'l_resource', x: 208, y: 84, title: '露水花丛', desc: '示意点位：清晨限定采集，刷新周期约 12 小时。', isSpoiler: false, status: 'published' },
  { _id: 'm03', regionId: 'demo', layerId: 'l_resource', x: 352, y: 176, title: '回声晶簇', desc: '示意点位：靠近后可触发环境音效。', isSpoiler: false, status: 'published' },
  { _id: 'm04', regionId: 'demo', layerId: 'l_chest', x: 148, y: 268, title: '旧城宝箱', desc: '示意点位：需要完成附近机关后开启。', isSpoiler: false, status: 'published' },
  { _id: 'm05', regionId: 'demo', layerId: 'l_chest', x: 296, y: 320, title: '钟楼补给', desc: '示意点位：内含恢复类道具。', isSpoiler: false, status: 'published' },
  { _id: 'm06', regionId: 'demo', layerId: 'l_chest', x: 428, y: 372, title: '密林藏匣', desc: '示意点位：藏在树根后方，缩放到 3 级以上更容易辨认。', isSpoiler: false, status: 'published' },
  { _id: 'm07', regionId: 'demo', layerId: 'l_boss', x: 256, y: 236, title: '守门者', desc: '示意点位：区域精英敌人，建议等级 20 以上挑战。', isSpoiler: false, status: 'published' },
  { _id: 'm08', regionId: 'demo', layerId: 'l_boss', x: 400, y: 88, title: '蚀化巨像', desc: '示意剧透点位：涉及未公开剧情，点击前会二次确认。', isSpoiler: true, status: 'published' },
  { _id: 'm09', regionId: 'demo', layerId: 'l_npc', x: 180, y: 400, title: '流浪商人', desc: '示意点位：出售限时素材，图层默认隐藏可在筛选中打开。', isSpoiler: false, status: 'published' },
  { _id: 'm10', regionId: 'demo', layerId: 'l_npc', x: 340, y: 440, title: '记录员', desc: '示意点位：提交探索记录的 NPC。', isSpoiler: false, status: 'published' },
  { _id: 'm11', regionId: 'demo', layerId: 'l_resource', x: 64, y: 448, title: '已移除的旧点位', desc: '示意：status=deprecated，不应渲染。', isSpoiler: false, status: 'deprecated' }
]

function clone(v) {
  return JSON.parse(JSON.stringify(v))
}

/**
 * 把任意来源的点位坐标归一到 0..512。
 * region.sourceWorldSize > 0 时按后台底图像素坐标换算，否则原样使用。
 */
function normalizeMarker(m, region) {
  var srcSize = region && Number(region.sourceWorldSize) > 0
    ? Number(region.sourceWorldSize)
    : 0
  var x = Number(m.x) || 0
  var y = Number(m.y) || 0
  if (srcSize > 0) {
    x = x / srcSize * WORLD_UNITS
    y = y / srcSize * WORLD_UNITS
  }
  // 容错：越界坐标钳制到世界内，避免点位飞出可视区
  x = Math.max(0, Math.min(WORLD_UNITS, x))
  y = Math.max(0, Math.min(WORLD_UNITS, y))
  return Object.assign({}, m, { x: x, y: y })
}

/** 生成本地示意数据包 */
function buildDemo(reason) {
  return {
    regions: clone(DEMO_REGIONS),
    layers: clone(DEMO_LAYERS),
    markers: DEMO_MARKERS.map(function (m) { return normalizeMarker(m, DEMO_REGIONS[0]) }),
    collectedIds: [],
    source: 'demo',
    isDemo: true,
    demoReason: reason || ''
  }
}

/**
 * 统一取数入口：云函数优先，失败/无数据整体降级到示意数据。
 * opts = { callCloud, regionId, version }
 * callCloud 由页面注入，便于在 Node 环境下单测。
 */
function fetchMapData(opts) {
  opts = opts || {}
  var callCloud = opts.callCloud
  var regionId = opts.regionId || ''
  var version = opts.version || ''

  if (typeof callCloud !== 'function') {
    return Promise.resolve(buildDemo('no-callCloud'))
  }

  var safe = function (p) {
    return Promise.resolve(p).catch(function () { return null })
  }
  var isValid = function (res, key) {
    return res && res.code === 0 && res.data &&
      (key ? Array.isArray(res.data[key]) && res.data[key].length : Array.isArray(res.data) && res.data.length)
  }

  return Promise.all([
    safe(callCloud('login', { action: 'getMapRegions', version: version })),
    safe(callCloud('login', { action: 'getMapLayers' })),
    safe(callCloud('collect-map', { action: 'getMarkers', regionId: regionId, version: version }))
  ]).then(function (res) {
    var regionRes = res[0]
    var layerRes = res[1]
    var markerRes = res[2]

    var cloudRegions = isValid(regionRes) ? regionRes.data : null
    var cloudLayers = isValid(layerRes) ? layerRes.data : null
    var cloudMarkers = isValid(markerRes, 'markers') ? markerRes.data.markers : null

    // 任一缺失就整体降级，避免云端区域 + 示意点位混用导致坐标错位
    if (!cloudRegions || !cloudLayers || !cloudMarkers) {
      return buildDemo('cloud-empty')
    }

    var region = cloudRegions.filter(function (r) {
      return !regionId || r.regionId === regionId || r._id === regionId
    })[0] || cloudRegions[0]

    return {
      regions: cloudRegions,
      layers: cloudLayers,
      markers: cloudMarkers.map(function (m) { return normalizeMarker(m, region) }),
      collectedIds: markerRes.data.collectedIds || [],
      source: 'cloud',
      isDemo: false,
      demoReason: ''
    }
  }).catch(function () {
    return buildDemo('cloud-error')
  })
}

/* ============ 物资筛选（侧边栏） ============
 * 「物资」= 同一图层下「同名点位」归为一类（layerId|title）。
 * 真实地图里同一种资源往往有多个刷新点，玩家要选的是「这次要找什么」，
 * 而不是「某个坐标」，所以按名称去重归组，勾选后该物资的所有点位一起显示。
 * 本节全部为纯函数，不依赖 wx API，可在 Node 环境下单测。
 */

/** 物资唯一键：图层 + 名称 */
function resourceKey(m) {
  return (m && m.layerId ? m.layerId : '') + '|' + (m && m.title ? m.title : '')
}

/**
 * 生成侧边栏物资目录。
 * @param {Array} markers 页面已加工的点位（含 layerName / layerColor / collected）
 * @param {Array} layers   图层定义，决定分组顺序
 * @returns {{groups: Array, keys: Array, total: Number}}
 *   groups: [{ id, name, icon, color, count, items: [{ id, title, desc, count, collected, markerIds }] }]
 */
function buildResourceCatalog(markers, layers) {
  var list = Array.isArray(markers) ? markers : []
  var defs = Array.isArray(layers) ? layers : []
  var byLayer = {}
  var order = []

  // 先按图层配置建组，保证侧边栏顺序与后台一致
  defs.forEach(function (l) {
    if (!l || !l._id || byLayer[l._id]) return
    byLayer[l._id] = {
      id: l._id, name: l.name || '未命名', icon: l.icon || '✦',
      color: l.color || '', items: [], _index: {}
    }
    order.push(l._id)
  })

  list.forEach(function (m) {
    if (!m || m.status === 'deprecated') return
    var lid = m.layerId || ''
    if (!byLayer[lid]) {
      // 图层配置缺失时兜底建组，避免点位在侧边栏里凭空消失
      byLayer[lid] = {
        id: lid, name: m.layerName || '其它', icon: '✦',
        color: m.layerColor || '', items: [], _index: {}
      }
      order.push(lid)
    }
    var g = byLayer[lid]
    var key = resourceKey(m)
    if (!g._index[key]) {
      g._index[key] = {
        id: key, title: m.title || '未命名点位', desc: m.desc || '',
        count: 0, collected: false, markerIds: []
      }
      g.items.push(g._index[key])
    }
    var item = g._index[key]
    item.count += 1
    item.markerIds.push(m._id)
    if (m.collected) item.collected = true
    if (!item.desc && m.desc) item.desc = m.desc
  })

  var keys = []
  var groups = order.map(function (id) {
    var g = byLayer[id]
    g.items.forEach(function (it) { keys.push(it.id) })
    return {
      id: g.id, name: g.name, icon: g.icon, color: g.color,
      items: g.items, count: g.items.length
    }
  }).filter(function (g) { return g.items.length > 0 })

  return { groups: groups, keys: keys, total: keys.length }
}

/**
 * 可见点位筛选：图层总闸 + 物资勾选，两级叠加。
 * opts = { selected, customized, groupOn }
 *  - customized=false：玩家未自定义过 → 按图层总闸全显（尊重图层默认）
 *  - customized=true ：只显示 selected[resourceKey]===true 的物资，且所属组必须开启
 *  - deprecated 永远不渲染
 */
function filterBySelection(markers, opts) {
  opts = opts || {}
  var selected = opts.selected || {}
  var customized = !!opts.customized
  var groupOn = opts.groupOn || {}
  var list = Array.isArray(markers) ? markers : []
  return list.filter(function (m) {
    if (!m || m.status === 'deprecated') return false
    if (groupOn[m.layerId] === false) return false
    if (!customized) return true
    return selected[resourceKey(m)] === true
  })
}

module.exports = {
  WORLD_UNITS: WORLD_UNITS,
  DEFAULT_SOURCE_WORLD_SIZE: DEFAULT_SOURCE_WORLD_SIZE,
  DEMO_REGIONS: DEMO_REGIONS,
  DEMO_LAYERS: DEMO_LAYERS,
  DEMO_MARKERS: DEMO_MARKERS,
  normalizeMarker: normalizeMarker,
  buildDemo: buildDemo,
  fetchMapData: fetchMapData,
  resourceKey: resourceKey,
  buildResourceCatalog: buildResourceCatalog,
  filterBySelection: filterBySelection
}
