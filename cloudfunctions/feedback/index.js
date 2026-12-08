/**
 * 云函数：feedback
 * 功能：提交反馈工单、查询我的反馈、运营查询全部工单、玩家投稿提交
 *       兑换码管理（增删查 + 新码订阅消息推送）、活动日历数据管理、订阅授权记录
 * 归环攻略组小程序
 *
 * 反馈类型：map_error(地图报错)、content_error(内容错误)、suggestion(建议)、other
 * 投稿：submitArticle动作，初始状态pending，需人工审核
 * 兑换码：getRedeemCodes（公开读）/ addRedeemCode / removeRedeemCode（需 isAdmin）
 * 活动：getActivities（公开读）/ addActivity / updateActivity / removeActivity（需 isAdmin）
 * 订阅：saveSubscribeAuth（记录用户订阅授权）/ checkAdmin（前端判断管理入口显隐）
 * 攻略：saveGuide（管理员保存角色深度攻略 guide 字段，白名单更新不覆盖基础数据）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 默认管理员密码（管理员登录用，绕开 openid 手动配置）
// 可在云数据库 config 集合的 adminPassword 字段覆盖（改后即时生效，无需重新部署）
const DEFAULT_ADMIN_PWD = 'Guihuan@2026'

// ================= 跨源活动去重（微博 / QQ 频道同活动只显示一条） =================
// 背景：wiki-sync 写入 activities 时按精确 title 查重，但两源对同一公告提取的标题
//       常不一致（微博带 #话题#【福利】前缀，QQ 是纯文字），导致同一活动落两条文档。
//       这里在「展示层」兜底：按归一化标题去重，保留信息更全的一条，处理历史重复文档。
// 归一化：去掉【方括号标签】、#微博话题#、活动通用词、空白、转小写、截断
function normActTitle(t) {
  return String(t || '')
    .replace(/【[^】]*】/g, '')          // 去掉【活动】【福利】【限定】等
    .replace(/#[^#]*#/g, '$1')            // 去掉微博话题 # 井号（保留词本身）
    .replace(/\[[^\]]*\]/g, '')           // 去掉 [公告] 等半角方括号标签
    .replace(/(活动|福利|限定|新|开启|来袭|预告|速报|公告)/g, '') // 去掉活动通用词
    .replace(/\s+/g, '')                  // 去空白
    .toLowerCase()
    .slice(0, 30)
}
// 同一批活动按归一化标题去重，保留信息更全的（desc 更长 + 有官方链接 + 先入库优先）
function dedupActivities(list) {
  const map = new Map()
  for (const a of list) {
    const key = normActTitle(a.title)
    if (!key) { map.set('_raw_' + a._id, a); continue } // 归一化后为空则按原_id保留
    const ex = map.get(key)
    if (!ex) { map.set(key, a); continue }
    // 信息完整度打分：desc 长度 + 有官方链接加分 + createTime 早的优先（先发布的为准）
    const scoreA = (a.desc ? a.desc.length : 0) + (a.officialUrl ? 50 : 0)
    const scoreB = (ex.desc ? ex.desc.length : 0) + (ex.officialUrl ? 50 : 0)
    if (scoreA > scoreB) map.set(key, a)
  }
  return Array.from(map.values())
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 提交反馈（隐私合规：仅存用户主动填写的文字/图片，不存储 openid 等用户标识）
    if (event.action === 'submit') {
      const { type, desc, imgUrls, contentId } = event
      if (!desc || !desc.trim()) return { code: 400, msg: '请填写反馈内容' }

      await db.collection('feedbacks').add({
        data: {
          type: type || 'other',
          desc: desc.trim(),
          imgUrls: imgUrls || [],
          contentId: contentId || '',
          status: 'pending',
          adminNote: '',
          createTime: db.serverDate()
        }
      })
      return { code: 0, msg: '反馈已提交' }
    }

    // 查询我的反馈
    if (event.action === 'getMine') {
      const res = await db.collection('feedbacks')
        .where({ openid: OPENID })
        .orderBy('createTime', 'desc')
        .limit(20)
        .get()
      return { code: 0, data: res.data }
    }

    // 运营查询全部工单（需管理员权限）
    if (event.action === 'getAll') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const status = event.status || 'pending'
      const page = event.page || 1
      const pageSize = event.pageSize || 20
      const where = {}
      if (status !== 'all') where.status = status

      const res = await db.collection('feedbacks')
        .where(where)
        .orderBy('createTime', 'desc')
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .get()
      return { code: 0, data: res.data }
    }

    // 运营处理工单
    if (event.action === 'process') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { feedbackId, adminNote, status } = event
      await db.collection('feedbacks').doc(feedbackId).update({
        data: {
          status: status || 'done',
          adminNote: adminNote || '',
          processTime: db.serverDate()
        }
      })
      return { code: 0, msg: '处理完成' }
    }

    // 玩家投稿提交
    if (event.action === 'submitArticle') {
      const { type, title, content, images } = event
      if (!title || !content) return { code: 400, msg: '标题和内容不能为空' }

      await db.collection('submissions').add({
        data: {
          type: type || 'guide',
          title: title.trim(),
          content: content.trim(),
          images: images || [],
          status: 'pending',  // pending/approved/rejected
          adminNote: '',
          createTime: db.serverDate()
        }
      })
      return { code: 0, msg: '投稿已提交，等待审核', data: { id: Date.now() } }
    }

    // 查询我的投稿
    if (event.action === 'mySubmissions') {
      const res = await db.collection('submissions')
        .where({ openid: OPENID })
        .orderBy('createTime', 'desc')
        .limit(20)
        .get()
      return { code: 0, data: res.data }
    }

    // ================= 兑换码聚合页 =================

    // 查询当前用户是否管理员（前端据此显示/隐藏管理入口，真正权限校验仍在此云函数）
    // 同时返回调用者自己的 openid（仅返回给本人，供控制台追加管理员时使用）
    if (event.action === 'checkAdmin') {
      return { code: 0, data: { isAdmin: await isAdmin(OPENID), openid: OPENID } }
    }

    // 管理员密码登录：密码正确 → 将调用者登记为管理员（首个管理员开通 / 运营者自助准入）
    // 密码来源：config.adminPassword（可在控制台修改）→ 未配置时用代码内置默认值
    // 无需手动配置 openid，也无需"首个访问者"抢占——知道密码即可成为管理员
    if (event.action === 'verifyAdminPwd') {
      const pwd = String(event.pwd || '')
      const cfg = await getConfig()
      const expectPwd = String(cfg.adminPassword || DEFAULT_ADMIN_PWD)
      if (!pwd || pwd !== expectPwd) {
        return { code: 400, msg: '密码错误' }
      }
      const ok = await addAdmin(OPENID)
      if (!ok) return { code: 500, msg: '开通失败，请稍后重试' }
      return { code: 0, msg: '管理员开通成功' }
    }

    // ================= 深度攻略（角色 guide 字段，管理员在小程序内编辑） =================

    // 读取角色攻略（公开读，只返回 guide/tagline/positions/images，不返回基础数据）
    // 详情页展示深度攻略 + 编辑页回填表单都用这个，统一走 feedback 避免依赖 login
    if (event.action === 'getGuide') {
      const { id } = event
      if (!id) return { code: 400, msg: '缺少角色ID' }
      const res = await db.collection('characters').doc(id).get().catch(() => null)
      if (!res || !res.data) return { code: 404, msg: '角色不存在' }
      const c = res.data
      return {
        code: 0,
        data: {
          guide: c.guide || null,
          tagline: c.tagline || '',
          positions: c.positions || [],
          images: c.images || []
        }
      }
    }

    // 攻略tab「角色攻略」分区聚合：返回已写深度攻略的角色精简列表（公开读）
    // 点击进入对应角色详情页看完整攻略。guide 字段含实质内容（skills/chain/cultivation/build/team/images 任一非空）才展示
    if (event.action === 'getGuidedCharacters') {
      const res = await db.collection('characters')
        .where({ guide: _.exists(true) })
        .limit(100)
        .get()
        .catch(() => ({ data: [] }))
      const data = (res.data || []).filter(c => {
        const g = c.guide
        if (!g || typeof g !== 'object') return false
        return (g.skills && g.skills.length) || g.chain || g.cultivation || g.build || g.team || (g.images && g.images.length)
      }).map(c => ({
        _id: c._id,
        type: 'character',
        name: c.name,
        nameEn: c.nameEn,
        element: c.element,
        rarity: c.rarity,
        cover: c.cover,
        tagline: c.tagline || '',
        positions: c.positions || [],
        // 字段映射到 article-card 渲染槽位
        title: c.name,
        summary: c.tagline || ((c.positions || []).join(' · ')) || c.desc || '点击查看完整攻略'
      }))
      return { code: 0, data }
    }

    // 保存角色深度攻略（需管理员权限）：白名单字段更新，只写 guide/tagline/positions/images，
    // 不触碰角色基础数据；wiki-sync 同步白名单亦不含这些字段，双方互不覆盖
    if (event.action === 'saveGuide') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { id, guide, tagline, positions, images } = event
      if (!id) return { code: 400, msg: '缺少角色ID' }
      if (!guide || typeof guide !== 'object' || Array.isArray(guide)) {
        return { code: 400, msg: '攻略数据格式错误' }
      }
      // 体积保护：整份内容序列化后不超过 100KB（防止误贴大文本撑爆文档）
      const size = JSON.stringify({ guide, tagline, positions, images }).length
      if (size > 100 * 1024) {
        return { code: 400, msg: '攻略内容过大（超过100KB），请精简文字或减少条目' }
      }
      // 前置存在性检查：角色文档不存在时自动创建一个最小文档（含 name），
      // 让管理员无需先跑 wiki-sync 即可为任意本地 MOCK 角色编辑并保存攻略
      const exist = await db.collection('characters').doc(id).get().catch(() => null)
      if (!exist || !exist.data) {
        try {
          await db.collection('characters').add({
            data: {
              _id: id,
              name: String(event.name || '').trim(),
              source: 'guide-editor',
              createTime: db.serverDate()
            }
          })
        } catch (e) {
          // 并发创建 _id 冲突时忽略，继续走下面的 update
        }
      }
      const data = { guide }
      if (tagline !== undefined) data.tagline = String(tagline || '').trim()
      if (positions !== undefined) data.positions = Array.isArray(positions) ? positions : []
      if (images !== undefined) data.images = Array.isArray(images) ? images : []
      data.guideUpdateTime = db.serverDate()
      await db.collection('characters').doc(id).update({ data })
      return { code: 0, msg: '攻略已保存' }
    }

    // 兑换码列表（公开读，只返回未删除的，按创建时间倒序）
    if (event.action === 'getRedeemCodes') {
      const res = await db.collection('redeem_codes')
        .where({ status: 'published' })
        .orderBy('createTime', 'desc')
        .limit(100)
        .get()
      // 服务端用服务器时间标注是否过期（前端还会用本地时间兜底重算一次）
      const now = Date.now()
      const data = res.data.map(c => ({
        ...c,
        expired: !!(c.expireTime && c.expireTime > 0 && c.expireTime <= now)
      }))
      return { code: 0, data }
    }

    // 新增兑换码（需管理员权限），成功后向已授权用户推送订阅消息
    if (event.action === 'addRedeemCode') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { code, source, reward, expireTime } = event
      const codeStr = String(code || '').trim()
      const rewardStr = String(reward || '').trim()
      if (!codeStr) return { code: 400, msg: '兑换码不能为空' }
      if (!rewardStr) return { code: 400, msg: '奖励内容不能为空' }
      // expireTime 为毫秒时间戳；0 或不传表示长期有效
      const expire = Number(expireTime) || 0
      if (expire && expire < Date.now()) return { code: 400, msg: '过期时间不能早于当前时间' }

      const addRes = await db.collection('redeem_codes').add({
        data: {
          code: codeStr,
          source: String(source || '').trim(),
          reward: rewardStr,
          expireTime: expire,
          status: 'published',
          createTime: db.serverDate()
        }
      })

      // 推送订阅消息（内部自带降级：未配置模板/用户未授权/发送失败都不影响新增结果）
      const push = await pushRedeemNotify({ reward: rewardStr, code: codeStr })

      return { code: 0, msg: '兑换码已添加', data: { id: addRes._id, push } }
    }

    // 删除兑换码（需管理员权限；软删除保留审计记录，列表查询自动过滤）
    if (event.action === 'removeRedeemCode') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { id } = event
      if (!id) return { code: 400, msg: '缺少兑换码ID' }
      await db.collection('redeem_codes').doc(id).update({
        data: { status: 'deleted', deleteTime: db.serverDate() }
      })
      return { code: 0, msg: '已删除' }
    }

    // ================= 活动日历 =================

    // 活动列表（公开读，含未开始/进行中/已结束，前端按月渲染日历）
    if (event.action === 'getActivities') {
      const res = await db.collection('activities')
        .where({ status: 'published' })
        .orderBy('startTime', 'desc')
        .limit(200)
        .get()
      // 跨源去重：微博/QQ 频道同一活动只返回一条（按归一化标题，信息更全的优先）
      return { code: 0, data: dedupActivities(res.data) }
    }

    // 新增活动（需管理员权限）
    if (event.action === 'addActivity') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { title, startTime, endTime, desc } = event
      const start = Number(startTime)
      const end = Number(endTime)
      if (!title || !String(title).trim()) return { code: 400, msg: '活动名称不能为空' }
      if (!start || !end) return { code: 400, msg: '开始/结束时间不能为空' }
      if (end <= start) return { code: 400, msg: '结束时间必须晚于开始时间' }

      const addRes = await db.collection('activities').add({
        data: {
          title: String(title).trim(),
          startTime: start,
          endTime: end,
          desc: String(desc || '').trim(),
          status: 'published',
          // 开始前1小时提醒标记（resource-alert 巡检用，避免重复推送）
          notifiedBeforeStart: false,
          createTime: db.serverDate()
        }
      })
      return { code: 0, msg: '活动已添加', data: { id: addRes._id } }
    }

    // 更新活动（需管理员权限；修改开始时间会重置提醒标记以便重新提醒）
    if (event.action === 'updateActivity') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { id, title, startTime, endTime, desc } = event
      if (!id) return { code: 400, msg: '缺少活动ID' }
      const data = {}
      if (title !== undefined) {
        if (!String(title).trim()) return { code: 400, msg: '活动名称不能为空' }
        data.title = String(title).trim()
      }
      const start = startTime !== undefined ? Number(startTime) : undefined
      const end = endTime !== undefined ? Number(endTime) : undefined
      if (start) data.startTime = start
      if (end) data.endTime = end
      if (start || end) {
        const s = start || 0
        const e = end || 0
        if (s && e && e <= s) return { code: 400, msg: '结束时间必须晚于开始时间' }
        // 开始时间变动 → 重置提醒标记（保持原值不变时不重置，防止重复推送）
        if (start) data.notifiedBeforeStart = false
      }
      if (desc !== undefined) data.desc = String(desc).trim()
      await db.collection('activities').doc(id).update({ data })
      return { code: 0, msg: '活动已更新' }
    }

    // 删除活动（需管理员权限；软删除）
    if (event.action === 'removeActivity') {
      if (!await isAdmin(OPENID)) {
        return { code: 403, msg: '无权限' }
      }
      const { id } = event
      if (!id) return { code: 400, msg: '缺少活动ID' }
      await db.collection('activities').doc(id).update({
        data: { status: 'deleted', deleteTime: db.serverDate() }
      })
      return { code: 0, msg: '已删除' }
    }

    // ================= 订阅授权记录 =================

    // 记录用户对某类订阅消息的授权结果（accept=同意 / 其他=拒绝）
    if (event.action === 'saveSubscribeAuth') {
      const template = event.template || ''
      if (!template) return { code: 400, msg: '缺少模板标识' }
      const status = event.result === 'accept' ? 'accept' : 'reject'
      const exist = await db.collection('subscribe_users')
        .where({ openid: OPENID, template })
        .limit(1)
        .get()
      if (exist.data.length > 0) {
        const data = { status, updateTime: db.serverDate() }
        if (status === 'accept') data.acceptCount = _.inc(1)
        await db.collection('subscribe_users').doc(exist.data[0]._id).update({ data })
      } else {
        await db.collection('subscribe_users').add({
          data: {
            openid: OPENID,
            template,
            status,
            acceptCount: status === 'accept' ? 1 : 0,
            updateTime: db.serverDate()
          }
        })
      }
      return { code: 0 }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[feedback] 错误', err)
    return { code: 500, msg: '服务器错误', error: err.message }
  }
}

/**
 * 校验是否为管理员
 */
async function isAdmin(openid) {
  try {
    const configRes = await db.collection('config').limit(1).get()
    if (configRes.data.length > 0) {
      const adminList = configRes.data[0].adminOpenidList || []
      return adminList.includes(openid)
    }
  } catch (e) { /* 忽略 */ }
  return false
}

/**
 * 读取 config 配置文档（不存在时返回空对象）
 */
async function getConfig() {
  try {
    const res = await db.collection('config').limit(1).get()
    return res.data[0] || {}
  } catch (e) {
    return {}
  }
}

/**
 * 将 openid 加入管理员名单（幂等：已在名单则跳过；config 不存在时自动创建文档）
 */
async function addAdmin(openid) {
  try {
    const cfg = await getConfig()
    if (!cfg._id) {
      // 自动创建集合 + 初始化文档（add 到不存在的集合会自动建集合）
      await db.collection('config').add({
        data: {
          _id: 'global',
          minVersion: '1.0.0',
          grayUserList: [],
          adminOpenidList: [openid],
          darkModeLocked: true,
          tileMaxZoom: 6,
          tileMinZoom: 0,
          resourceAlertThreshold: 0.2,
          currentGameVersion: 'v2.1.0',
          tileCDNDomain: '',
          alertWebhook: '',
          spoilerDefaultOn: true,
          spoilerKeywords: ['内测泄露', '未公开剧情', '测试服爆料'],
          publicBetaDate: '2026-12-31'
        }
      })
      return true
    }
    const list = cfg.adminOpenidList || []
    if (!list.includes(openid)) {
      await db.collection('config').doc(cfg._id).update({
        data: { adminOpenidList: _.addToSet(openid) }
      })
    }
    return true
  } catch (e) {
    console.warn('[feedback] addAdmin 失败', e.message)
    return false
  }
}

// ================= 订阅消息推送（兑换码上新） =================

/**
 * 新兑换码上线 → 向已授权用户推送订阅消息
 * 降级策略（任何一步失败都不抛出、不影响新增结果）：
 *   1. config 集合未配置 subscribeTemplates.redeem → 跳过推送，仅写日志
 *   2. 单个用户未授权/授权额度用完（errCode 43101）→ 标记该用户状态，继续下一个
 *   3. 单条发送失败 → 计入 fail，继续下一个
 *   4. 整体异常 → 写入 subscribe_push_log 留痕，返回统计
 */
async function pushRedeemNotify(codeDoc) {
  const stats = { template: 'redeem', total: 0, success: 0, fail: 0, unauthorized: 0, reason: '' }
  try {
    // 模板 ID 存放在 config 集合（管理员可改），未配置则降级跳过
    const configRes = await db.collection('config').limit(1).get()
    const tmplId = ((configRes.data[0] || {}).subscribeTemplates || {}).redeem || ''
    if (!tmplId) {
      stats.reason = '未配置订阅消息模板ID（config.subscribeTemplates.redeem）'
      await writePushLog(stats, codeDoc)
      return stats
    }

    const usersRes = await db.collection('subscribe_users')
      .where({ template: 'redeem', status: 'accept' })
      .limit(1000)
      .get()
    stats.total = usersRes.data.length
    // openapi 频率保守上限：单次最多发 200 条
    for (const u of usersRes.data.slice(0, 200)) {
      try {
        await cloud.openapi.subscribeMessage.send({
          touser: u.openid,
          templateId: tmplId,
          page: 'packageA/pages/redeem/index',
          miniprogramState: 'formal',
          data: {
            thing1: { value: '新兑换码上线' },
            thing2: { value: cutStr(codeDoc.reward, 20) },
            time3: { value: formatTime(Date.now()) }
          }
        })
        stats.success++
      } catch (e) {
        stats.fail++
        // 43101 = 用户未订阅或订阅额度已用完 → 标记为 expired，避免反复尝试
        if (e.errCode === 43101) {
          stats.unauthorized++
          await markSubscribeUser(u._id, 'expired')
        }
        console.warn('[feedback] 订阅消息单条发送失败', e.errCode, e.errMsg)
      }
    }
  } catch (err) {
    stats.reason = err.message
    console.error('[feedback] 兑换码推送整体失败', err)
  }
  await writePushLog(stats, codeDoc)
  return stats
}

/**
 * 标记订阅用户状态（未授权/额度用完时调用，用户重新订阅后会恢复 accept）
 */
async function markSubscribeUser(id, status) {
  try {
    await db.collection('subscribe_users').doc(id).update({
      data: { status, updateTime: db.serverDate() }
    })
  } catch (e) { /* 忽略：标记失败不影响主流程 */ }
}

/**
 * 推送留痕（subscribe_push_log，便于回查推送结果与降级原因）
 */
async function writePushLog(stats, codeDoc) {
  try {
    await db.collection('subscribe_push_log').add({
      data: {
        ...stats,
        code: codeDoc ? codeDoc.code : '',
        time: db.serverDate()
      }
    })
  } catch (e) { /* 忽略：日志失败不影响主流程 */ }
}

// ================= 通用小工具 =================

/** 毫秒时间戳 → 'YYYY-MM-DD HH:mm' */
function formatTime(ts) {
  const d = new Date(ts)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 截断字符串（订阅消息 thing 字段有长度上限） */
function cutStr(str, max) {
  const s = String(str || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}
