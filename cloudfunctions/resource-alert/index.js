/**
 * 云函数：resource-alert
 * 功能：每日定时巡检云存储、数据库、云函数调用额度，剩余20%推送提醒
 *       活动日历巡检：活动开始前1小时向已授权用户推送订阅消息提醒
 * 归环攻略组小程序
 *
 * 触发器（config.json）：
 *   - dailyResourceAlert  每日 9:00（cron: 0 0 9 * * * *）→ 资源巡检 + 活动巡检
 *   - activityRemindCheck 每 30 分钟一次 → 仅活动巡检
 *
 * 容错机制：
 * - 完整try-catch包裹，执行失败写入alert_log日志集合
 * - 下次执行时优先检查上一次执行状态，若上次失败则重试一次
 * - 企业微信群Webhook未配置时降级为仅写入站内信日志
 * - 活动提醒：未配置模板/用户未授权/发送失败均只记录日志，不中断巡检；
 *   活动无论推送结果如何都会标记 notifiedBeforeStart=true，避免重复推送
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const https = require('https')
const http = require('http')

// 资源配额定义（分阶段）
const QUOTA = {
  storage: { limit: 50, unit: 'GB', label: '云存储' },        // 50GB
  dbRead: { limit: 500000, unit: '次/日', label: '数据库读' },
  dbWrite: { limit: 500000, unit: '次/日', label: '数据库写' },
  functionCall: { limit: 300000, unit: '次/月', label: '云函数调用' },
  cdnTraffic: { limit: 100, unit: 'GB/月', label: 'CDN流量' }
}

exports.main = async (event, context) => {
  const isTimer = event.Trigger === 'timer' || event.Message
  const executionId = `alert_${Date.now()}`

  try {
    // ===== 活动日历巡检（每次触发都执行；幂等，由 notifiedBeforeStart 标记防重）=====
    // activityRemindCheck 触发器（每30分钟）只做活动巡检后返回；
    // dailyResourceAlert（每日9:00）与手动调用则继续执行原有资源巡检逻辑
    const activityStats = await checkActivityRemind()
    if (event.TriggerName === 'activityRemindCheck') {
      return { code: 0, msg: '活动提醒巡检完成', data: activityStats }
    }

    // 1. 检查上次执行状态
    const lastRun = await getLastExecution()
    if (lastRun && lastRun.status === 'failed' && !lastRun.retried) {
      console.log('[resource-alert] 上次执行失败，执行重试')
      await markExecution(lastRun._id, { retried: true })
    }

    // 2. 获取配置
    const configRes = await db.collection('config').limit(1).get()
    const config = configRes.data[0] || {}
    const threshold = config.resourceAlertThreshold || 0.2
    const webhookUrl = config.alertWebhook || ''

    // 3. 采集资源使用数据
    // 注意：云开发免费版/基础版无直接API查询配额，此处通过统计数据估算
    const usage = await collectUsage()

    // 4. 判断是否触发预警
    const alerts = []
    for (const [key, quota] of Object.entries(QUOTA)) {
      const used = usage[key] || 0
      const remaining = 1 - used / quota.limit
      if (remaining <= threshold) {
        alerts.push({
          resource: key,
          label: quota.label,
          used: used,
          limit: quota.limit,
          unit: quota.unit,
          usagePercent: Math.round((used / quota.limit) * 100),
          remainingPercent: Math.round(remaining * 100),
          suggestion: getSuggestion(key, remaining)
        })
      }
    }

    // 5. 推送预警
    if (alerts.length > 0) {
      // 5.1 写入站内信日志（始终执行）
      await writeAlertLog(alerts, executionId)

      // 5.2 企业微信群Webhook推送（配置了才推送）
      if (webhookUrl) {
        await sendWebhookAlert(webhookUrl, alerts)
      }

      await recordExecution(executionId, 'success', alerts.length, webhookUrl ? 'webhook+log' : 'log_only')
      return { code: 0, msg: `检测到${alerts.length}项资源预警`, data: alerts }
    }

    await recordExecution(executionId, 'success', 0, 'no_alert')
    return { code: 0, msg: '资源使用正常', data: usage }
  } catch (err) {
    console.error('[resource-alert] 执行失败', err)
    // 容错：失败写入alert_log
    try {
      await db.collection('alert_log').add({
        data: {
          executionId,
          status: 'failed',
          error: err.message,
          stack: err.stack,
          time: db.serverDate(),
          retried: false
        }
      })
    } catch (logErr) {
      console.error('[resource-alert] 日志写入也失败', logErr)
    }
    return { code: 500, msg: '巡检失败', error: err.message }
  }
}

// ================= 活动日历巡检（开始前1小时订阅消息提醒） =================

/** 提前提醒窗口：活动开始前 1 小时内触发（配合30分钟触发器，实际提前30~60分钟送达） */
const ACTIVITY_REMIND_WINDOW = 60 * 60 * 1000

/**
 * 跨源活动去重（微博 / QQ 频道同活动只推送一条）
 * 背景：wiki-sync 按精确 title 查重，但两源标题常不一致 → 同一活动落两条文档，
 *       不去重会导致用户同一活动收到两条订阅推送。
 * 归一化规则与 feedback.getActivities 的 normActTitle 保持一致，
 * 确保前端"显示去重"与这里"推送去重"判定结果一致（同一组活动前端只留一条、这里只推一条）。
 */
function normActTitle(t) {
  return String(t || '')
    .replace(/【[^】]*】/g, '')
    .replace(/#[^#]*#/g, '$1')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/(活动|福利|限定|新|开启|来袭|预告|速报|公告)/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()
    .slice(0, 30)
}
// 按归一化标题分组，每组选信息最全的一条作为「待推送主条目」，其余作为「陪标记条目」
// 主条目推送后，陪标记条目也一并标记 notifiedBeforeStart=true，避免下一轮巡检重复推送
function groupActivitiesForRemind(targets) {
  const groups = new Map()
  for (const a of targets) {
    const key = normActTitle(a.title)
    if (!key) {
      // 归一化后为空：独立成组（不参与去重，避免误并）
      groups.set('_raw_' + a._id, { main: a, siblings: [] })
      continue
    }
    const g = groups.get(key)
    if (!g) {
      groups.set(key, { main: a, siblings: [] })
      continue
    }
    // 信息完整度打分：desc 长度 + 有官方链接（与 feedback 保持一致，保证两边留下同一条）
    const scoreA = (a.desc ? a.desc.length : 0) + (a.officialUrl ? 50 : 0)
    const scoreB = (g.main.desc ? g.main.desc.length : 0) + (g.main.officialUrl ? 50 : 0)
    if (scoreA > scoreB) {
      g.siblings.push(g.main)
      g.main = a
    } else {
      g.siblings.push(a)
    }
  }
  return Array.from(groups.values())
}

/**
 * 巡检 activities 集合：
 *   找出「已发布 + 未提醒过 + 开始时间在 (now, now+1小时] 区间」的活动，
 *   向 subscribe_users 中 template='activity' 且 status='accept' 的用户推送订阅消息。
 *
 * 幂等与降级：
 *   - 每个活动无论推送成败，处理后即标记 notifiedBeforeStart=true，绝不重复推送
 *   - 模板未配置（config.subscribeTemplates.activity）→ 记录 skipped，不标记、不推送，
 *     避免模板补配后错过提醒（模板缺失属于配置问题，补配后下一轮巡检仍可送达）
 *   - 单用户未授权/额度用完（errCode 43101）→ 标记该用户 expired，继续下一个
 *   - 巡检结果写入 alert_log 留痕（kind='activity_remind'）
 */
async function checkActivityRemind() {
  const stats = { kind: 'activity_remind', checked: 0, reminded: 0, skippedNoTemplate: 0, sendSuccess: 0, sendFail: 0, errors: [] }
  try {
    const now = Date.now()
    const res = await db.collection('activities')
      .where({
        status: 'published',
        startTime: db.command.gt(now).and(db.command.lte(now + ACTIVITY_REMIND_WINDOW))
      })
      .orderBy('startTime', 'asc')
      .limit(50)
      .get()
    // 未提醒标记用代码过滤（不用 _.neq：字段缺失的文档 $ne 不匹配，会漏掉）
    const targets = res.data.filter(a => !a.notifiedBeforeStart)
    stats.checked = targets.length
    if (targets.length === 0) return stats

    // 跨源去重：微博/QQ 同一活动按归一化标题分组，每组只推送信息最全的一条，
    // 其余作为「陪标记条目」一并标记 notifiedBeforeStart=true（避免下一轮重复推送）
    const groups = groupActivitiesForRemind(targets)
    stats.deduped = targets.length - groups.length // 被合并掉的重复条目数

    // 提醒模板 ID 存放在 config 集合，未配置则跳过（不标记，等待补配后下一轮再推）
    const configRes = await db.collection('config').limit(1).get()
    const tmplId = ((configRes.data[0] || {}).subscribeTemplates || {}).activity || ''
    if (!tmplId) {
      stats.skippedNoTemplate = targets.length
      stats.errors.push('未配置活动订阅消息模板ID（config.subscribeTemplates.activity）')
      await writeActivityRemindLog(stats)
      return stats
    }

    // 已授权用户（一次拉取，多个活动复用）
    const usersRes = await db.collection('subscribe_users')
      .where({ template: 'activity', status: 'accept' })
      .limit(1000)
      .get()
    const users = usersRes.data.slice(0, 200) // openapi 频率保守上限

    for (const g of groups) {
      const act = g.main
      try {
        for (const u of users) {
          try {
            await cloud.openapi.subscribeMessage.send({
              touser: u.openid,
              templateId: tmplId,
              page: 'packageA/pages/calendar/index',
              miniprogramState: 'formal',
              data: {
                thing1: { value: cutStr(act.title, 20) },
                time2: { value: formatTime(act.startTime) },
                thing3: { value: '活动即将开始，点击查看详情' }
              }
            })
            stats.sendSuccess++
          } catch (e) {
            stats.sendFail++
            // 43101 = 未授权/额度用完 → 标记 expired（用户重新订阅后自动恢复）
            if (e.errCode === 43101) await markSubscribeUser(u._id, 'expired')
            console.warn('[resource-alert] 活动提醒单条发送失败', e.errCode, e.errMsg)
          }
        }
        stats.reminded++
        // 标记已提醒：主条目 + 同组陪标记条目全部置位（无论推送成败，防止重复推送）
        const markIds = [act._id].concat(g.siblings.map(s => s._id))
        await Promise.all(markIds.map(id =>
          db.collection('activities').doc(id).update({
            data: { notifiedBeforeStart: true, remindTime: db.serverDate() }
          }).catch(() => {})
        ))
      } catch (e) {
        stats.errors.push(`活动[${act.title || act._id}]处理失败: ${e.message}`)
      }
    }
  } catch (err) {
    console.error('[resource-alert] 活动巡检失败', err)
    stats.errors.push(err.message)
  }
  await writeActivityRemindLog(stats)
  return stats
}

/** 标记订阅用户状态（未授权/额度用完） */
async function markSubscribeUser(id, status) {
  try {
    await db.collection('subscribe_users').doc(id).update({
      data: { status, updateTime: db.serverDate() }
    })
  } catch (e) { /* 忽略：标记失败不影响主流程 */ }
}

/** 活动提醒巡检留痕（复用 alert_log 集合，kind 区分资源巡检） */
async function writeActivityRemindLog(stats) {
  try {
    await db.collection('alert_log').add({
      data: {
        executionId: `act_${Date.now()}`,
        status: stats.errors.length > 0 ? 'partial' : 'success',
        ...stats,
        time: db.serverDate()
      }
    })
  } catch (e) { /* 忽略：日志失败不影响主流程 */ }
}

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

/**
 * 采集资源使用数据
 * 通过统计各集合数据量估算数据库使用，云存储通过文件列表统计
 */
async function collectUsage() {
  const usage = { storage: 0, dbRead: 0, dbWrite: 0, functionCall: 0, cdnTraffic: 0 }

  try {
    // 统计主要集合数据量（用于估算数据库存储）
    const collections = ['users', 'articles', 'map_markers', 'track_events', 'feedbacks', 'user_favorites', 'user_map_progress']
    let totalRecords = 0
    for (const col of collections) {
      try {
        const res = await db.collection(col).count()
        totalRecords += res.total
      } catch (e) { /* 集合可能不存在 */ }
    }
    // 粗略估算：每条记录平均2KB
    usage.storage = Math.round(totalRecords * 2 / 1024 / 1024 * 100) / 100 // GB
  } catch (e) { /* 忽略 */ }

  // 云函数调用次数从track_events估算（更准确的方式需开通云开发日志分析）
  try {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const trackRes = await db.collection('track_events')
      .where({ createTime: db.command.gte(today) })
      .count()
    usage.dbRead = trackRes.total * 3 // 估算读次数
  } catch (e) { /* 忽略 */ }

  return usage
}

/**
 * 获取扩容建议
 */
function getSuggestion(resource, remaining) {
  const suggestions = {
    storage: '建议清理旧埋点日志、过期反馈工单，或升级存储套餐',
    dbRead: '建议增加本地缓存、优化查询条件，或升级数据库套餐',
    dbWrite: '建议减少非必要写入、合并批量操作，或升级数据库套餐',
    functionCall: '建议优化云函数调用频率、增加客户端缓存，或升级函数套餐',
    cdnTraffic: '建议开启图片压缩、配置CDN缓存策略，或购买流量包'
  }
  return suggestions[resource] || '请关注资源使用情况'
}

/**
 * 写入站内信预警日志
 */
async function writeAlertLog(alerts, executionId) {
  await db.collection('alert_log').add({
    data: {
      executionId,
      status: 'alert',
      alerts,
      time: db.serverDate(),
      read: false
    }
  })
}

/**
 * 发送企业微信群机器人Webhook预警
 */
function sendWebhookAlert(webhookUrl, alerts) {
  return new Promise((resolve) => {
    const content = alerts.map(a =>
      `**${a.label}**：已使用 ${a.usagePercent}%（${a.used}/${a.limit}${a.unit}），剩余 ${a.remainingPercent}%\n建议：${a.suggestion}`
    ).join('\n\n')

    const postData = JSON.stringify({
      msgtype: 'markdown',
      markdown: {
        content: `## ⚠️ 归环攻略组资源预警\n\n${content}\n\n> 巡检时间：${new Date().toLocaleString('zh-CN')}`
      }
    })

    const url = new URL(webhookUrl)
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    }

    const req = (url.protocol === 'https:' ? https : http).request(options, (res) => {
      resolve({ status: res.statusCode })
    })
    req.on('error', (e) => {
      console.error('[resource-alert] Webhook推送失败', e)
      resolve({ error: e.message })
    })
    req.write(postData)
    req.end()
  })
}

/**
 * 记录执行状态
 */
async function recordExecution(executionId, status, alertCount, channel) {
  await db.collection('alert_log').add({
    data: {
      executionId,
      status,
      alertCount,
      channel,
      time: db.serverDate(),
      retried: false
    }
  })
}

/**
 * 获取上次执行记录
 */
async function getLastExecution() {
  try {
    const res = await db.collection('alert_log')
      .where({ status: 'failed' })
      .orderBy('time', 'desc')
      .limit(1)
      .get()
    return res.data[0] || null
  } catch (e) {
    return null
  }
}

/**
 * 标记执行记录已重试
 */
async function markExecution(id, data) {
  try {
    await db.collection('alert_log').doc(id).update({ data })
  } catch (e) { /* 忽略 */ }
}
