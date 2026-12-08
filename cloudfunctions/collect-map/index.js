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

      // 获取用户已收集点位ID
      const collectedRes = await db.collection('user_map_progress')
        .where({ openid: OPENID })
        .field({ markerId: true })
        .get()
      const collectedIds = collectedRes.data.map(r => r.markerId)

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
      await db.collection('user_map_progress')
        .where({ openid: OPENID, markerId })
        .remove()
      return { code: 0, msg: '已取消' }
    }

    // 获取用户收集进度统计
    if (event.action === 'getProgress') {
      const version = event.version
      // 已收集数量
      const collectedCountRes = await db.collection('user_map_progress')
        .where({ openid: OPENID })
        .count()
      const collectedCount = collectedCountRes.total

      // 全服点位总数（published状态）
      const where = { status: 'published' }
      if (version) where.version = _.eq(version)
      const totalRes = await db.collection('map_markers').where(where).count()

      return {
        code: 0,
        data: {
          collectedCount,
          totalMarkers: totalRes.total
        }
      }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[collect-map] 错误', err)
    return { code: 500, msg: '服务器错误', error: err.message }
  }
}
