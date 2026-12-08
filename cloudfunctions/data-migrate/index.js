/**
 * 云函数：data-migrate
 * 功能：将角色（characters）、使灵（spirits）、资讯（news）三模块数据
 *       迁移至微信云开发数据库集合（任务29）
 *
 * 用法（在开发者工具云函数面板右键「云端安装依赖并上传」后）：
 *   本地调试或控制台调用，action 取值：
 *     - seed          全量幂等迁移（按 _id 存在即跳过，可重复执行）
 *     - seedForce     全量覆盖迁移（按 _id 存在则更新，慎用）
 *     - status        查看三个集合的迁移情况（文档数）
 *
 * 数据来源：miniprogram/utils/mock.js（data.js 由脚本自动提取生成）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const DATA = require('./data.js')

// 集合与数据的映射
const COLLECTIONS = [
  { name: 'characters', data: DATA.characters },
  { name: 'spirits', data: DATA.spirits },
  { name: 'news', data: DATA.news }
]

// 业务云函数（feedback / resource-alert / wiki-sync 等）依赖的其他集合：
// 这些云函数不自动建集合，统一在此创建（空集合，data 为空数组即跳过迁移循环）
const EXTRA_COLLECTIONS = [
  'redeem_codes',      // 兑换码
  'activities',        // 活动日历
  'subscribe_users',   // 订阅消息授权用户
  'subscribe_push_log',// 订阅推送留痕
  'config',            // 全局配置（含 adminOpenidList）
  'feedbacks',         // 玩家反馈
  'submissions',       // 投稿
  'alert_log',         // 资源预警日志
  'track_events',      // 埋点
  'wiki_sync_log'      // BWiki 同步留痕
].map(name => ({ name, data: [] }))

// 确保集合存在（已存在时 createCollection 会报错，忽略即可）
async function ensureCollections() {
  for (const col of COLLECTIONS.concat(EXTRA_COLLECTIONS)) {
    try {
      await db.createCollection(col.name)
      console.log('[data-migrate] 创建集合:', col.name)
    } catch (e) {
      // 集合已存在
    }
  }
}

// 单个集合迁移（幂等：_id 已存在则跳过/更新）
async function migrateCollection(col, force) {
  let inserted = 0
  let updated = 0
  let skipped = 0

  for (const doc of col.data) {
    const _id = doc._id
    try {
      const existed = await db.collection(col.name).doc(_id).get()
      if (existed && existed.data) {
        if (force) {
          await db.collection(col.name).doc(_id).set({ data: doc })
          updated++
        } else {
          skipped++
        }
      }
    } catch (e) {
      // doc 不存在时会抛错 → 新增
      await db.collection(col.name).add({ data: doc })
      inserted++
    }
  }
  return { collection: col.name, total: col.data.length, inserted, updated, skipped }
}

exports.main = async (event) => {
  const action = event.action || 'seed'

  try {
    // 查询迁移状态
    if (action === 'status') {
      const result = []
      for (const col of COLLECTIONS) {
        try {
          const res = await db.collection(col.name).count()
          result.push({ collection: col.name, cloudCount: res.total, localCount: col.data.length })
        } catch (e) {
          result.push({ collection: col.name, cloudCount: -1, localCount: col.data.length, error: '集合不存在' })
        }
      }
      return { code: 0, msg: 'ok', data: result }
    }

    // 迁移（seed / seedForce）
    if (action !== 'seed' && action !== 'seedForce') {
      return { code: 400, msg: '未知操作，支持 seed / seedForce / status' }
    }

    await ensureCollections()
    const result = []
    for (const col of COLLECTIONS.concat(EXTRA_COLLECTIONS)) {
      const r = await migrateCollection(col, action === 'seedForce')
      result.push(r)
      console.log('[data-migrate]', JSON.stringify(r))
    }
    return { code: 0, msg: '迁移完成', data: result }
  } catch (err) {
    console.error('[data-migrate] 错误', err)
    return { code: 500, msg: '迁移失败', error: err.message }
  }
}
