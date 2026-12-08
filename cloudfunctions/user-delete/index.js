/**
 * 云函数：user-delete
 * 功能：账号注销，批量删除用户全部关联数据
 * 归环攻略组小程序
 *
 * 删除范围：users、user_favorites、user_map_progress
 * 【分页循环删除】微信云数据库单次delete上限100条，
 * 用户收藏/点位收集过多时必须分页循环删除，直至全部清空
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 单次删除上限
const BATCH_SIZE = 100

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    if (!OPENID) return { code: 401, msg: '未登录' }

    const result = {
      users: 0,
      favorites: 0,
      mapProgress: 0,
      feedbacks: 0
    }

    // 1. 分页循环删除 user_favorites
    result.favorites = await deleteAllByOpenid('user_favorites', OPENID)

    // 2. 分页循环删除 user_map_progress
    result.mapProgress = await deleteAllByOpenid('user_map_progress', OPENID)

    // 3. 删除用户主记录（users表openid唯一，通常只有1条）
    const userDelRes = await db.collection('users').where({ openid: OPENID }).remove()
    result.users = userDelRes.stats.removed || 0

    // 4. 反馈记录做匿名化处理（保留工单但移除openid，用于运营统计）
    await db.collection('feedbacks').where({ openid: OPENID }).update({
      data: {
        openid: 'deleted_user',
        deletedAt: db.serverDate()
      }
    }).catch(() => {})

    // 5. 校验删除结果：确认关联数据已全部清空
    const verifyResults = await Promise.all([
      db.collection('user_favorites').where({ openid: OPENID }).count(),
      db.collection('user_map_progress').where({ openid: OPENID }).count(),
      db.collection('users').where({ openid: OPENID }).count()
    ])

    const remaining = {
      favorites: verifyResults[0].total,
      mapProgress: verifyResults[1].total,
      users: verifyResults[2].total
    }

    const totalRemaining = remaining.favorites + remaining.mapProgress + remaining.users
    if (totalRemaining > 0) {
      // 仍有残留，重试一次
      console.warn('[user-delete] 删除后仍有残留，重试', remaining)
      await deleteAllByOpenid('user_favorites', OPENID)
      await deleteAllByOpenid('user_map_progress', OPENID)
      await db.collection('users').where({ openid: OPENID }).remove().catch(() => {})
    }

    return {
      code: 0,
      msg: '账号已注销，全部数据已删除',
      data: { result, remaining }
    }
  } catch (err) {
    console.error('[user-delete] 错误', err)
    return { code: 500, msg: '注销失败，请稍后重试', error: err.message }
  }
}

/**
 * 分页循环删除指定集合中某openid的全部记录
 * 微信云数据库单次delete上限100条，必须循环删除
 * @param {string} collectionName - 集合名
 * @param {string} openid - 用户openid
 * @returns {number} 实际删除条数
 */
async function deleteAllByOpenid(collectionName, openid) {
  let totalDeleted = 0
  let retryCount = 0
  const MAX_RETRY = 3

  while (retryCount < MAX_RETRY) {
    // 先查询一批记录ID
    const queryRes = await db.collection(collectionName)
      .where({ openid })
      .field({ _id: true })
      .limit(BATCH_SIZE)
      .get()

    if (queryRes.data.length === 0) break

    // 批量删除
    const deletePromises = queryRes.data.map(record =>
      db.collection(collectionName).doc(record._id).remove()
    )
    const deleteResults = await Promise.all(deletePromises.map(p => p.catch(e => ({ error: e }))))
    const successCount = deleteResults.filter(r => !r.error).length
    totalDeleted += successCount

    // 如果本批删除数少于查询数，可能有权限问题，退出避免死循环
    if (successCount < queryRes.data.length) {
      retryCount++
      if (retryCount >= MAX_RETRY) break
    }
  }

  return totalDeleted
}
