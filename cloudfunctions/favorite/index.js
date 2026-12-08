/**
 * 云函数：favorite
 * 功能：攻略/角色收藏新增、删除、查询列表；点赞
 * 归环攻略组小程序
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 添加收藏
    if (event.action === 'add') {
      const { targetType, targetId } = event
      if (!targetType || !targetId) return { code: 400, msg: '参数不完整' }

      // 检查是否已收藏
      const exist = await db.collection('user_favorites')
        .where({ openid: OPENID, targetType, targetId })
        .count()
      if (exist.total > 0) return { code: 0, msg: '已收藏' }

      await db.collection('user_favorites').add({
        data: {
          openid: OPENID,
          targetType,
          targetId,
          createTime: db.serverDate()
        }
      })
      return { code: 0, msg: '收藏成功' }
    }

    // 取消收藏
    if (event.action === 'remove') {
      const { targetType, targetId } = event
      await db.collection('user_favorites')
        .where({ openid: OPENID, targetType, targetId })
        .remove()
      return { code: 0, msg: '已取消' }
    }

    // 查询收藏列表
    if (event.action === 'list') {
      const targetType = event.targetType
      const page = event.page || 1
      const pageSize = event.pageSize || 20
      const where = { openid: OPENID }
      if (targetType) where.targetType = targetType

      const res = await db.collection('user_favorites')
        .where(where)
        .orderBy('createTime', 'desc')
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .get()

      // 批量获取收藏内容详情
      const favorites = res.data
      const contentIds = favorites.map(f => f.targetId)
      let contentList = []
      if (contentIds.length > 0) {
        const colMap = { article: 'articles', character: 'characters' }
        const colName = colMap[targetType] || 'articles'
        try {
          const contentRes = await db.collection(colName)
            .where({ _id: _.in(contentIds) })
            .get()
          contentList = contentRes.data
        } catch (e) { /* 集合可能不存在 */ }
      }

      return { code: 0, data: { list: contentList, favorites } }
    }

    // 检查是否已收藏
    if (event.action === 'check') {
      const { targetType, targetId } = event
      const res = await db.collection('user_favorites')
        .where({ openid: OPENID, targetType, targetId })
        .count()
      return { code: 0, data: { favorited: res.total > 0 } }
    }

    // 点赞/取消点赞
    if (event.action === 'like') {
      const { targetType, targetId, like } = event
      const colMap = { article: 'articles', character: 'characters' }
      const colName = colMap[targetType]
      if (!colName) return { code: 400, msg: '无效类型' }
      await db.collection(colName).doc(targetId).update({
        data: { likeCount: _.inc(like ? 1 : -1) }
      }).catch(() => {})
      return { code: 0 }
    }

    // 获取已收集角色ID列表
    if (event.action === 'getCollectedCharacters') {
      const res = await db.collection('user_favorites')
        .where({ openid: OPENID, targetType: 'character' })
        .field({ targetId: true })
        .get()
      return { code: 0, data: res.data.map(r => r.targetId) }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[favorite] 错误', err)
    return { code: 500, msg: '服务器错误', error: err.message }
  }
}
