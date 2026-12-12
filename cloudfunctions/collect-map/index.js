/**
 * 云函数：collect-map
 * 功能：地图点位标记收集/取消、读取用户收集进度、获取地图点位
 * 归环攻略组小程序
 *
 * 按客户端version过滤过期点位，deprecated状态点位不返回
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // ==================== 互动地图开关（只读 / 独立隔离） ====================
    // 只新增此 action，下面 getMarkers / collect / uncollect / getProgress 一行未改。
    // 关键：默认放行——集合不存在、文档不存在、读取异常一律返回 enabled:true，
    // 绝不因为开关配置缺失/云函数抖动把现有正式版地图关掉。
    // 旧版小程序不会调用此 action，行为完全不变；带 map-gate 的新版本才读取。
    if (event.action === 'getMapSwitch') {
      const DEFAULT_NOTICE = '互动地图正在维护中，请稍后再来~'
      try {
        const r = await db.collection('map_config').doc('switch').get()
        const d = (r && r.data) || {}
        return {
          code: 0,
          data: {
            enabled: d.enabled !== false,
            notice: String(d.notice || DEFAULT_NOTICE).slice(0, 120),
            updatedAt: d.updatedAt || null,
            exists: true
          }
        }
      } catch (e) {
        console.warn('[collect-map] map_config/switch 读取失败，按「开启」放行', e && e.message)
        return { code: 0, data: { enabled: true, notice: DEFAULT_NOTICE, updatedAt: null, exists: false } }
      }
    }

    // 获取地图点位（按区域+版本过滤，排除deprecated）
    if (event.action === 'getMarkers') {
      const version = event.version
      const where = { status: 'published' }
      if (event.regionId) where.regionId = event.regionId
      if (version) where.version = _.eq(version)

      // 分批获取（云数据库单次limit 100）
      let markers = []
      const pageSize = 100
      let page = 0
      try {
        while (true) {
          const res = await db.collection('map_markers')
            .where(where)
            .skip(page * pageSize)
            .limit(pageSize)
            .get()
          markers = markers.concat(res.data)
          if (res.data.length < pageSize) break
          page++
          if (page > 20) break // 安全上限2000条
        }
      } catch (e) {
        // 集合尚未创建 / 查询异常：返回空列表让小程序正常降级，
        // 绝不因为读不到点位就抛 500 打断整条取数链路
        console.warn('[collect-map] 点位查询失败，按空列表处理', e && e.message)
        markers = []
      }

      // 用户收集进度：该集合在玩家第一次点「收集」前可能根本不存在，
      // 且服务端直接调用时 OPENID 可能为空。此处必须容错，否则一次查询
      // 失败会让 getMarkers 返回 500 → fetchMapData 第三路失效 → 整体降级示意数据。
      let collectedIds = []
      if (OPENID) {
        try {
          const collectedRes = await db.collection('user_map_progress')
            .where({ openid: OPENID })
            .field({ markerId: true })
            .get()
          collectedIds = collectedRes.data.map(r => r.markerId)
        } catch (e) {
          console.warn('[collect-map] 收集进度查询失败，按空进度处理', e && e.message)
          collectedIds = []
        }
      }

      return {
        code: 0,
        data: {
          markers,
          collectedIds
        }
      }
    }

    // 标记点位已收集
    if (event.action === 'collect') {
      const { markerId, version } = event
      if (!markerId) return { code: 400, msg: '缺少点位ID' }
      if (!OPENID) return { code: 401, msg: '无法获取用户标识' }

      // 检查是否已收集
      const exist = await db.collection('user_map_progress')
        .where({ openid: OPENID, markerId })
        .count()
      if (exist.total > 0) {
        return { code: 0, msg: '已收集' }
      }

      await db.collection('user_map_progress').add({
        data: {
          openid: OPENID,
          markerId,
          version: version || '',
          collectedAt: db.serverDate()
        }
      })
      return { code: 0, msg: '收集成功' }
    }

    // 取消收集
    if (event.action === 'uncollect') {
      const { markerId } = event
      if (!markerId) return { code: 400, msg: '缺少点位ID' }
      if (!OPENID) return { code: 401, msg: '无法获取用户标识' }
      await db.collection('user_map_progress')
        .where({ openid: OPENID, markerId })
        .remove()
      return { code: 0, msg: '已取消' }
    }

    // 获取用户收集进度统计
    if (event.action === 'getProgress') {
      const version = event.version
      // 两个集合在「玩家从未收集过 / 后台尚未录入点位」时都可能不存在，
      // 分别容错，避免统计接口 500
      let collectedCount = 0
      if (OPENID) {
        try {
          const collectedCountRes = await db.collection('user_map_progress')
            .where({ openid: OPENID })
            .count()
          collectedCount = collectedCountRes.total
        } catch (e) {
          console.warn('[collect-map] 进度统计查询失败，按 0 处理', e && e.message)
        }
      }

      // 全服点位总数（published状态）
      const where = { status: 'published' }
      if (version) where.version = _.eq(version)
      let totalMarkers = 0
      try {
        const totalRes = await db.collection('map_markers').where(where).count()
        totalMarkers = totalRes.total
      } catch (e) {
        console.warn('[collect-map] 点位总数统计失败，按 0 处理', e && e.message)
      }

      return {
        code: 0,
        data: {
          collectedCount,
          totalMarkers
        }
      }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[collect-map] 错误', err)
    return { code: 500, msg: '服务器错误', error: err.message }
  }
}
