/**
 * 云函数：login
 * 功能：静默登录创建/更新用户openid记录，获取全局配置
 * 归环攻略组小程序
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

/**
 * 后台删除角色时会在 deleted_chars 写一条墓碑。
 * 小程序内置 MOCK 里还有一份角色数据，必须把已删除的 id / 名字下发给客户端，
 * 让它在「云端列表 + 本地 MOCK 补充 + 离线兜底」三个来源里一并过滤，
 * 否则后台删了、小程序仍会把角色补回来。集合不存在时静默返回空。
 */
async function readDeletedChars() {
  try {
    const r = await db.collection('deleted_chars').limit(1000).get()
    const docs = r.data || []
    return {
      ids: docs.map(d => String(d._id || d.charId || '')).filter(Boolean),
      names: docs.map(d => String(d.name || '')).filter(Boolean)
    }
  } catch (e) {
    return { ids: [], names: [] }
  }
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 静默登录：根据code换取openid（云开发中OPENID可直接获取）
    if (event.code || event.action === 'login' || !event.action) {
      // 查询用户是否已存在
      const userRes = await db.collection('users').where({ openid: OPENID }).get()

      if (userRes.data.length === 0) {
        // 新用户创建记录
        await db.collection('users').add({
          data: {
            openid: OPENID,
            nickName: '',
            avatarUrl: '',
            createTime: db.serverDate(),
            lastLoginTime: db.serverDate(),
            loginCount: 1,
            isGray: false,
            metadata: { isGray: false }
          }
        })
      } else {
        // 老用户更新登录信息
        await db.collection('users').where({ openid: OPENID }).update({
          data: {
            lastLoginTime: db.serverDate(),
            loginCount: _.inc(1)
          }
        })
      }

      return {
        code: 0,
        msg: 'ok',
        data: { openid: OPENID }
      }
    }

    // 获取全局配置
    if (event.action === 'getConfig') {
      const configRes = await db.collection('config').limit(1).get()
      let config = {}
      if (configRes.data.length > 0) {
        config = configRes.data[0]
        // 移除敏感字段
        delete config._id
        delete config.adminOpenidList
      }
      return { code: 0, data: config }
    }

    // 获取Banner列表
    if (event.action === 'getBanners') {
      const res = await db.collection('banners')
        .where({ status: 'published' })
        .orderBy('sort', 'asc')
        .limit(10)
        .get()
      return { code: 0, data: res.data }
    }

    // 获取首页聚合数据（任务29：角色 upPool + 官方热点资讯）
    if (event.action === 'getHomeData') {
      // 已公开角色（颂灵者情报），按稀有度倒序
      const charRes = await db.collection('characters')
        .where({ status: 'published' })
        .orderBy('rarity', 'desc')
        .limit(10)
        .get()
        .catch(() => ({ data: [] }))
      // 官方热点资讯，按 sort/时间倒序
      const newsRes = await db.collection('news')
        .where({ status: 'published' })
        .orderBy('sort', 'asc')
        .orderBy('publishTime', 'desc')
        .limit(10)
        .get()
        .catch(() => ({ data: [] }))
      return {
        code: 0,
        data: {
          upPool: charRes.data,
          hotNews: newsRes.data
        }
      }
    }

    // 获取使灵列表（任务29：使灵数据已迁移至 spirits 集合）
    if (event.action === 'getSpirits') {
      const res = await db.collection('spirits')
        .where({ status: 'published' })
        .limit(100)
        .get()
        .catch(() => ({ data: [] }))
      return { code: 0, data: res.data }
    }

    // 获取资讯列表（任务29：资讯数据已迁移至 news 集合）
    if (event.action === 'getNews') {
      // 支持按来源过滤：event.autoSync 为 true 时只返回官方同步条目（首页公告横幅用），
      // 避免人工作品按 sort 优先占满 limit 导致官方动态取不到
      const where = { status: 'published' }
      if (event.autoSync === true) where.autoSync = true
      const res = await db.collection('news')
        .where(where)
        .orderBy('sort', 'asc')
        .orderBy('publishTime', 'desc')
        .limit(event.pageSize || 20)
        .get()
        .catch(() => ({ data: [] }))
      return { code: 0, data: res.data }
    }

    // 获取攻略列表
    if (event.action === 'getArticles') {
      const page = event.page || 1
      const pageSize = event.pageSize || 10
      const where = { status: 'published' }
      if (event.category) where.category = event.category
      if (event.sort === 'featured') where.isFeatured = true

      let query = db.collection('articles').where(where)
      if (event.sort === 'latest') {
        query = query.orderBy('publishTime', 'desc')
      } else {
        query = query.orderBy('isFeatured', 'desc').orderBy('publishTime', 'desc')
      }
      const res = await query.skip((page - 1) * pageSize).limit(pageSize).get()
      return { code: 0, data: { list: res.data } }
    }

    // 获取攻略详情
    if (event.action === 'getArticleDetail') {
      const res = await db.collection('articles').doc(event.id).get()
        .catch(() => ({ data: null }))
      if (!res.data) return { code: 404, msg: '文章不存在' }

      // 增加浏览量（真实用户行为）
      await db.collection('articles').doc(event.id).update({
        data: { viewCount: _.inc(1) }
      }).catch(() => {})

      // 查询当前用户是否已点赞（真实点赞状态）
      let liked = false
      const likeRes = await db.collection('article_likes')
        .where({ openid: OPENID, articleId: event.id })
        .get().catch(() => ({ data: [] }))
      liked = likeRes.data.length > 0

      // 查询关联攻略
      let relatedArticles = []
      if (res.data.characterId) {
        const relatedRes = await db.collection('articles')
          .where({ characterId: res.data.characterId, _id: _.neq(event.id), status: 'published' })
          .limit(5)
          .get()
        relatedArticles = relatedRes.data
      }
      return {
        code: 0,
        data: {
          article: res.data,
          liked: liked,
          relatedArticles: relatedArticles
        }
      }
    }

    // 点赞/取消点赞攻略（每个用户对每篇文章仅一次，数据完全真实）
    if (event.action === 'toggleArticleLike') {
      const likeRes = await db.collection('article_likes')
        .where({ openid: OPENID, articleId: event.id })
        .get().catch(() => ({ data: [] }))

      if (likeRes.data.length > 0) {
        // 已点赞 → 取消
        await db.collection('article_likes').doc(likeRes.data[0]._id).remove()
        await db.collection('articles').doc(event.id).update({
          data: { likeCount: _.inc(-1) }
        }).catch(() => {})
        return { code: 0, data: { liked: false } }
      } else {
        // 未点赞 → 点赞
        await db.collection('article_likes').add({
          data: {
            openid: OPENID,
            articleId: event.id,
            createTime: db.serverDate()
          }
        })
        await db.collection('articles').doc(event.id).update({
          data: { likeCount: _.inc(1) }
        }).catch(() => {})
        return { code: 0, data: { liked: true } }
      }
    }

    // 获取角色列表
    if (event.action === 'getCharacters') {
      const res = await db.collection('characters')
        .where({ status: 'published' })
        .orderBy('rarity', 'desc')
        .limit(100)
        .get()
      const del = await readDeletedChars()
      const delIds = new Set(del.ids)
      const delNames = new Set(del.names)
      // 云端结果先按墓碑过滤；deletedIds/deletedNames 一并返回，供客户端过滤本地 MOCK
      const list = (res.data || []).filter(function (d) {
        return !delIds.has(String(d._id)) && !(d.name && delNames.has(String(d.name)))
      })
      return { code: 0, data: list, deletedIds: del.ids, deletedNames: del.names }
    }

    // 获取角色详情
    // 注意：articles 集合可能尚未创建（本环境一直只有本地 MOCK 攻略），且详情页
    // 并不使用返回的 relatedArticles（相关攻略由页面读 MOCK.articles）。
    // 这里必须容错，否则一个不存在的集合会让整个云函数抛错返回 500，
    // 客户端会误判成「角色不存在」并回退到本地 MOCK 的第一个角色，
    // 于是云端新增的角色（后台新建、艾丽卡等）点进去全变成「归还者」。
    if (event.action === 'getCharacterDetail') {
      const del = await readDeletedChars()
      if (del.ids.indexOf(String(event.id)) >= 0) {
        return {
          code: 404, msg: '该角色已下架', deleted: true,
          deletedIds: del.ids, deletedNames: del.names
        }
      }
      const res = await db.collection('characters').doc(event.id).get()
        .catch(() => ({ data: null }))
      if (!res.data) return { code: 404, msg: '角色不存在' }
      let relatedArticles = []
      try {
        const relatedRes = await db.collection('articles')
          .where({ characterId: event.id, status: 'published' })
          .limit(10)
          .get()
        relatedArticles = relatedRes.data || []
      } catch (e) {
        // 集合不存在 / 复合索引缺失都不影响角色详情本身
      }
      return {
        code: 0,
        data: { character: res.data, relatedArticles },
        deletedIds: del.ids, deletedNames: del.names
      }
    }

    // 获取PV列表
    // 注意：pvs 是新建集合，status + publishTime 的复合索引可能还没建，
    // orderBy 会直接抛错导致整个云函数失败（客户端只能回退 mock 占位封面）。
    // 这里降级为「先取全量、内存里过滤排序」，保证任何时候都能返回真实数据。
    if (event.action === 'getPVs') {
      let list = []
      try {
        const res = await db.collection('pvs')
          .where({ status: 'published' })
          .orderBy('publishTime', 'desc')
          .limit(50)
          .get()
        list = res.data || []
      } catch (e) {
        try {
          const res2 = await db.collection('pvs').limit(100).get()
          list = (res2.data || []).filter(function (d) { return d.status === 'published' })
        } catch (e2) {
          list = []
        }
      }
      list.sort(function (a, b) { return (b.publishTime || 0) - (a.publishTime || 0) })
      return { code: 0, data: list }
    }

    // 获取地图区域列表
    if (event.action === 'getMapRegions') {
      const version = event.version
      const where = { status: 'published' }
      if (version) where.version = version
      const res = await db.collection('map_regions').where(where).get()
      return { code: 0, data: res.data }
    }

    // 获取地图图层列表
    if (event.action === 'getMapLayers') {
      const res = await db.collection('map_layers').get()
      return { code: 0, data: res.data }
    }

    // Wiki热门词条
    if (event.action === 'getWikiHot') {
      const collections = ['wiki_items', 'wiki_quests', 'wiki_npcs', 'wiki_monsters', 'wiki_achievements']
      const typeMap = ['item', 'quest', 'npc', 'monster', 'achievement']
      let allEntries = []
      for (let i = 0; i < collections.length; i++) {
        try {
          const res = await db.collection(collections[i])
            .where({ status: 'published' })
            .orderBy('viewCount', 'desc')
            .limit(event.pageSize || 10)
            .get()
          res.data.forEach(item => {
            allEntries.push({ ...item, type: typeMap[i] })
          })
        } catch (e) { /* 集合可能不存在 */ }
      }
      allEntries.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
      return { code: 0, data: allEntries.slice(0, event.pageSize || 10) }
    }

    // Wiki各库数量
    if (event.action === 'getWikiCounts') {
      const collections = ['wiki_items', 'wiki_quests', 'wiki_npcs', 'wiki_monsters', 'wiki_achievements']
      const keys = ['item', 'quest', 'npc', 'monster', 'achievement']
      const counts = {}
      for (let i = 0; i < collections.length; i++) {
        try {
          const res = await db.collection(collections[i]).where({ status: 'published' }).count()
          counts[keys[i]] = res.total
        } catch (e) { counts[keys[i]] = 0 }
      }
      return { code: 0, data: counts }
    }

    // Wiki词条详情
    if (event.action === 'getWikiDetail') {
      const collectionMap = {
        item: 'wiki_items', quest: 'wiki_quests', npc: 'wiki_npcs',
        monster: 'wiki_monsters', achievement: 'wiki_achievements'
      }
      const colName = collectionMap[event.type]
      if (!colName) return { code: 400, msg: '无效的词条类型' }
      const res = await db.collection(colName).doc(event.id).get().catch(() => ({ data: null }))
      if (!res.data) return { code: 404, msg: '词条不存在' }
      // 增加浏览量
      await db.collection(colName).doc(event.id).update({
        data: { viewCount: _.inc(1) }
      }).catch(() => {})
      // 关联词条
      let related = []
      if (res.data.relatedIds && res.data.relatedIds.length > 0) {
        const relRes = await db.collection(colName)
          .where({ _id: _.in(res.data.relatedIds.slice(0, 10)) })
          .get()
        related = relRes.data.map(r => ({ ...r, type: event.type }))
      }
      return { code: 0, data: { entry: res.data, related } }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[login] 云函数错误', err)
    return { code: 500, msg: '服务器内部错误', error: err.message }
  }
}
