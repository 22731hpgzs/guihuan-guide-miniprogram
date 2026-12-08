/**
 * 云函数：track
 * 功能：统一接收前端埋点事件，写入埋点数据表
 * 归环攻略组小程序
 *
 * 规范：所有埋点统一由本云函数接收，禁止页面单独埋点
 * 支持批量上报，自动补充时间戳等信息
 * 隐私合规：不存储 openid 等任何用户标识（匿名统计，与《隐私政策》一致）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  try {
    let events = event.events
    // 兼容单条上报
    if (!events && event.event) {
      events = [{ event: event.event, params: event.params, timestamp: event.timestamp, page: event.page }]
    }
    if (!events || !Array.isArray(events) || events.length === 0) {
      return { code: 400, msg: '无埋点数据' }
    }

    // 合法事件名白名单
    const validEvents = [
      'map_open', 'map_layer_toggle', 'map_marker_click', 'map_collect',
      'article_view', 'pv_play', 'favorite_add', 'feedback_submit',
      'share_tap', 'poster_generate', 'submit_publish'
    ]

    // 批量写入（云数据库单次add支持Promise.all并发）
    const tasks = events
      .filter(e => validEvents.includes(e.event))
      .map(e => {
        return db.collection('track_events').add({
          data: {
            event: e.event,
            params: e.params || {},
            page: e.page || '',
            timestamp: e.timestamp || Date.now(),
            createTime: db.serverDate(),
            // 客户端信息
            clientInfo: {
              platform: event.platform || '',
              model: event.model || '',
              system: event.system || '',
              version: event.version || ''
            }
          }
        })
      })

    await Promise.all(tasks)

    return { code: 0, msg: 'ok', count: tasks.length }
  } catch (err) {
    console.error('[track] 埋点写入失败', err)
    return { code: 500, msg: '埋点写入失败', error: err.message }
  }
}
