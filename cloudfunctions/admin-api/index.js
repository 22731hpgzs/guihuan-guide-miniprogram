/**
 * 云函数：admin-api
 * 网页运营后台（admin/image-admin.html）专用接口
 *
 * 安全模型（v2）：
 *   - 口令：scrypt 加盐哈希存 config.adminPasswordHash，兼容老的明文 adminPassword
 *   - 令牌：HMAC 签名的 <过期时间>.<签名>，默认 8 小时；改口令/全部下线下 tokenVersion+1 → 旧令牌立刻失效
 *   - 限流：同 IP 连续 5 次失败开始锁定（3 分钟起指数增长），10 分钟内全局 40 次失败则全局锁 15 分钟
 *   - 审计：写操作与登录尝试落 admin_logs（时间/IP/UA/对象），保留 500 条
 *   - CORS：只回白名单来源，其它站点读不到响应
 *
 * 能力：
 *   ping            连通性探测
 *   login           口令换 token（限流 + 弱口令标记）
 *   securityStatus  安全中心数据（会话剩余、失败次数、日志条数…）
 *   changePassword  改口令（旧 token 全部作废）
 *   revokeAll       其它会话全部下线
 *   logout          记一笔退出
 *   logs / clearLogs 审计日志
 *   overview / listChars / getChar / saveChar / deleteChar
 *   upload / tempUrls / deleteFile
 *   audit / auditVerify / auditFix
 *   whoami / listAdmins / addAdmin / updateAdmin / removeAdmin
 *   listWxAdmins / addWxAdmin / removeWxAdmin
 *   opsOverview / opsRedeem* / opsActivity* / opsFeedback* / opsSubmission* / opsGray* / opsSync*
 *   opsMapData / opsMapBootstrap / opsMapRegion* / opsMapLayer* / opsMapMarker*
 */
const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const { AsyncLocalStorage } = require('async_hooks')
const createOps = require('./ops.js')

// 请求级上下文：把「当前操作者」带进审计日志，避免并发请求串号
const REQ_CTX = new AsyncLocalStorage()

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 默认口令：可在云数据库 config 集合的 adminPassword 字段覆盖（改后即时生效，无需重新部署）
// 用默认口令登录时接口会回 token.weak = true，后台会挂横幅提醒尽快改掉
const DEFAULT_ADMIN_PWD = 'Guihuan@2026'

/* ==================== 安全策略参数 ==================== */
// 会话有效期：到期必须重新输入口令。token 是签名令牌（HMAC），校验不需要查库，所以很快
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000
// 剩余不足这么多时，前端提示「即将过期」
const TOKEN_SOON_MS = 30 * 60 * 1000

// 口令强度：长度下限，以及明确的弱口令黑名单（小写比较）
const MIN_PWD_LEN = 10
const WEAK_PWDS = [
  '123456', '1234567', '12345678', '123456789', '1234567890',
  'password', 'password123', 'admin', 'admin123', 'qwerty123',
  'abc123456', 'guihuan', 'guihuan2026', 'guihuan@2026', '88888888'
]

// 登录限流：同一来源连续 5 次失败开始锁定，时长按失败次数指数增长（3 分钟起，最长 1 小时）
const FAIL_THRESHOLD = 5
const LOCK_BASE_MS = 3 * 60 * 1000
const LOCK_MAX_MS = 60 * 60 * 1000
// 全局熔断：10 分钟内累计 40 次失败 → 所有来源一起锁 15 分钟（挡分布式撞库）
const GLOBAL_FAIL_MAX = 40
const GLOBAL_WINDOW_MS = 10 * 60 * 1000
const GLOBAL_LOCK_MS = 15 * 60 * 1000

// 安全相关集合：失败计数 + 审计日志
const GUARD_COLL = 'admin_guard'
const LOG_COLL = 'admin_logs'
// 多管理员账号：owner 由 config 超管口令兜底（永远有效），其余账号存这张表
const ADMIN_COLL = 'admin_accounts'
const ROLE_OWNER = 'owner'
const ROLE_ADMIN = 'admin'
const LOG_KEEP = 500      // 日志最多保留条数，超出时按时间淘汰最旧的
const LOG_LIST_MAX = 200  // 单次最多返回条数

// 删除墓碑：小程序内置 MOCK 里还有一份角色数据，光删云端文档会被本地兜底补回来，
// 表现为「后台删了、小程序还在」。删除时写一条墓碑，小程序据此外置过滤。
const TOMB_COLL = 'deleted_chars'

// 允许跨域调用本接口的来源。命中的来源才回 ACAO 头，其余来源浏览器直接读不到响应
// （HTTP 网关是公开地址，CORS 是浏览器侧的第二道门；真正的门是口令 + token）
const CORS_ORIGIN_RULES = [
  /^https:\/\/([a-z0-9-]+\.)*workbuddy\.host$/i,
  /^https:\/\/([a-z0-9-]+\.)*tcloudbaseapp\.com$/i,
  /^http:\/\/localhost(:\d+)?$/i,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/i
]

const ELEMENTS = ['光', '暗', '岩', '冰', '火', '水', '风']
const STATUSES = ['published', 'draft', 'archived']

// 可写字符串字段白名单（其余字段一律忽略，防止误改 _id / 同步时间 / 内部标记）
const STR_FIELDS = {
  name: 60, nameEn: 60, element: 8, elementEn: 20, faction: 60, position: 60,
  role: 60, weapon: 60, gender: 8, spiritName: 60, spiritEn: 60, spiritCover: 400,
  cover: 400, portrait: 400, hd: 400, desc: 4000, quote: 2000, tagline: 200,
  birthday: 40, cv: 60, wikiUrl: 600, source: 60
}
const ARR_FIELDS = ['positions', 'images']

// 云存储前缀：与 miniprogram/utils/util.js 的 CLOUD_FILE_PREFIX 保持一致
const ENV_ID = 'cloud1-d0g9a165t9da7d7c9'
const CLOUD_PREFIX = 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/'

// 网页后台上传：只允许写进 images/ 下，防止误写到其它目录
const UPLOAD_PREFIX = 'images/'
// 单文件上限（base64 解码后），够放 4K 立绘；再大请先压缩
const UPLOAD_MAX_BYTES = 6 * 1024 * 1024

// 数据体检覆盖的集合（不存在的集合会被跳过，不报错）
const AUDIT_COLLECTIONS = ['characters', 'news', 'pvs', 'wallpapers', 'spirits']
// 每个集合「必须有图」的字段，缺了就记为空
const REQUIRED_IMG = {
  characters: ['cover', 'portrait'],
  news: ['cover'],
  pvs: ['cover']
}
// 占位图特征：这些文件是兜底图，不该出现在正式数据里
const PLACEHOLDER_RE = /(empty-art|empty|placeholder|default|noimg|logo)\.(png|jpe?g|webp)$/i

function isImgValue(v) {
  return typeof v === 'string' && (/^\/images\//.test(v) || /^cloud:\/\//.test(v))
}

// 递归收集文档里的图片字段（最多两层嵌套，够覆盖 guide / images 这类结构）
function walkImages(obj, prefix, out, depth) {
  if (!obj || typeof obj !== 'object' || depth > 2) return
  Object.keys(obj).forEach(function (k) {
    if (k === '_id') return
    var v = obj[k]
    var f = prefix ? prefix + '.' + k : k
    if (typeof v === 'string') {
      if (isImgValue(v)) out.push({ field: f, value: v })
    } else if (Array.isArray(v)) {
      v.forEach(function (it, i) {
        if (isImgValue(it)) out.push({ field: f + '[' + i + ']', value: it })
      })
    } else if (v && typeof v === 'object') {
      walkImages(v, f, out, depth + 1)
    }
  })
}

function classifyImg(v) {
  if (/^\/images\//.test(v)) return 'local'
  if (/^cloud:\/\//.test(v)) return PLACEHOLDER_RE.test(v) ? 'placeholder' : 'cloud'
  return 'unknown'
}

/* ==================== 口令与令牌 ==================== */

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex')
}

function hmacHex(secret, msg) {
  return crypto.createHmac('sha256', String(secret)).update(String(msg)).digest('hex')
}

// 定长比较：避免通过响应时间差异猜口令或签名
function safeEq(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  if (x.length !== y.length) return false
  return crypto.timingSafeEqual(x, y)
}

// scrypt 加盐哈希：库里不存明文口令（老数据是明文，第一次改口令后自动迁移）
function scryptHex(pwd, salt) {
  return crypto.scryptSync(String(pwd), String(salt), 32).toString('hex')
}

async function loadCfg() {
  try {
    const r = await db.collection('config').limit(1).get()
    return (r.data && r.data[0]) || {}
  } catch (e) {
    return {}
  }
}

// 签名密钥：优先用 config.tokenSecret；没有就由环境 + 凭据派生（保证冷启动之间一致）
function cfgSecret(cfg) {
  if (cfg.tokenSecret) return String(cfg.tokenSecret)
  const seed = String(cfg.adminPasswordHash || cfg.adminPassword || DEFAULT_ADMIN_PWD)
  return sha256('gh-token-v2|' + ENV_ID + '|' + seed)
}

// 是否还在用默认/明文口令
function pwdIsWeak(cfg) {
  if (!cfg.adminPasswordHash) return true
  return false
}

async function verifyPassword(input) {
  const pwd = String(input || '')
  if (!pwd) return false
  const cfg = await loadCfg()
  if (cfg.adminPasswordHash && cfg.adminPwdSalt) {
    return safeEq(scryptHex(pwd, cfg.adminPwdSalt), cfg.adminPasswordHash)
  }
  // 兼容老数据：config.adminPassword 明文（或内置默认值）
  const stored = String(cfg.adminPassword || DEFAULT_ADMIN_PWD)
  return safeEq(sha256(pwd), sha256(stored))
}

/* ==================== 多管理员账号 ==================== */
// 超管兜底：config 里的口令始终是 owner 身份，不会因为 admin_accounts 为空/被清空而把人锁在门外。
// 其余账号：admin_accounts 集合，scrypt 加盐哈希存口令，role=owner/admin，可停用。
function ownerIdentity() {
  return { uid: 'owner', role: ROLE_OWNER, username: '超管口令' }
}

async function findAdminByName(username) {
  try {
    const r = await db.collection(ADMIN_COLL).where({ username: String(username).trim().toLowerCase() }).limit(1).get()
    return (r.data || [])[0] || null
  } catch (e) { return null }
}

async function verifyAdminAccount(username, password) {
  const u = String(username || '').trim().toLowerCase()
  const p = String(password || '')
  if (!u || !p) return null
  const doc = await findAdminByName(u)
  if (!doc || doc.enabled === false || !doc.passwordHash || !doc.salt) return null
  if (!safeEq(scryptHex(p, doc.salt), doc.passwordHash)) return null
  return doc
}

// 把签名密钥落库（一次即可），落不下来就用派生值，不影响可用性
async function ensureSecret(cfg) {
  if (cfg.tokenSecret) return String(cfg.tokenSecret)
  const rnd = crypto.randomBytes(24).toString('hex')
  try {
    if (cfg._id) {
      await db.collection('config').doc(cfg._id).update({ data: { tokenSecret: rnd, updateTime: db.serverDate() } })
    } else {
      await addWithEnsure('config', { tokenSecret: rnd, adminPassword: DEFAULT_ADMIN_PWD, tokenVersion: 0, createTime: db.serverDate() })
    }
    return rnd
  } catch (e) {
    console.warn('[admin-api] tokenSecret 未落库，用派生密钥：', e.message)
    return cfgSecret(cfg)
  }
}

/**
 * 令牌格式 v3：<exp 36 进制>.<uid base64url>.<hmac 前 40 位>
 * uid 参与签名，改不了身份；改口令/全部下线会 tokenVersion +1，旧 token 全部作废。
 * 兼容 v2 两段式旧令牌（一律视为 owner），保证升级后已登录的会话不被踢出。
 */
async function mintToken(cfg, identity) {
  const conf = cfg || await loadCfg()
  const secret = await ensureSecret(conf)
  const exp = Date.now() + TOKEN_TTL_MS
  const ver = Number(conf.tokenVersion || 0)
  const ident = identity || ownerIdentity()
  const uid = String(ident.uid || 'owner')
  const uidPart = Buffer.from(uid).toString('base64url')
  const sig = hmacHex(secret, 'v3|' + exp + '|' + ver + '|' + uid).slice(0, 40)
  return {
    token: exp.toString(36) + '.' + uidPart + '.' + sig,
    expiresAt: exp, ttl: TOKEN_TTL_MS, version: ver, weak: pwdIsWeak(conf), identity: ident
  }
}

async function checkToken(event) {
  const raw = String(event.token || '')
  const parts = raw.split('.')
  const expiredMsg = '会话已失效，请重新输入口令'
  const cfg = await loadCfg()
  const ver = Number(cfg.tokenVersion || 0)
  const secret = cfgSecret(cfg)

  // 旧格式 v2：<exp>.<sig>，一律视为 owner（兼容已发出的令牌，直到过期）
  if (parts.length === 2) {
    const exp2 = parseInt(parts[0], 36)
    const sig2 = parts[1]
    if (!isFinite(exp2) || sig2.length !== 40) return { ok: false, msg: expiredMsg }
    if (!safeEq(sig2, hmacHex(secret, 'v2|' + exp2 + '|' + ver).slice(0, 40))) return { ok: false, msg: expiredMsg }
    if (Date.now() > exp2) return { ok: false, msg: '会话已过期，请重新输入口令' }
    return { ok: true, expiresAt: exp2, remainMs: exp2 - Date.now(), nearExpire: (exp2 - Date.now()) < TOKEN_SOON_MS, identity: ownerIdentity() }
  }

  if (parts.length !== 3) return { ok: false, msg: expiredMsg }
  const exp = parseInt(parts[0], 36)
  let uid = ''
  try { uid = Buffer.from(parts[1], 'base64url').toString('utf8') } catch (e) { return { ok: false, msg: expiredMsg } }
  const sig = parts[2]
  if (!isFinite(exp) || !uid || sig.length !== 40) return { ok: false, msg: expiredMsg }
  if (!safeEq(sig, hmacHex(secret, 'v3|' + exp + '|' + ver + '|' + uid).slice(0, 40))) return { ok: false, msg: expiredMsg }
  if (Date.now() > exp) return { ok: false, msg: '会话已过期，请重新输入口令' }

  let identity
  if (uid === 'owner') {
    identity = ownerIdentity()
  } else {
    const id = uid.replace(/^adm_/, '')
    const doc = await db.collection(ADMIN_COLL).doc(id).get().catch(function () { return null })
    if (!doc || !doc.data || doc.data.enabled === false) {
      return { ok: false, msg: '账号已被停用或删除，请重新登录' }
    }
    identity = { uid: uid, role: doc.data.role === ROLE_OWNER ? ROLE_OWNER : ROLE_ADMIN, username: doc.data.username || uid }
  }
  return { ok: true, expiresAt: exp, remainMs: exp - Date.now(), nearExpire: (exp - Date.now()) < TOKEN_SOON_MS, identity: identity }
}

/* ==================== 登录失败限流 ==================== */

function ipOf(event) {
  const h = (event && event.headers) || {}
  const xff = h['x-forwarded-for'] || h['X-Forwarded-For'] || ''
  const first = String(xff).split(',')[0].trim()
  if (first) return first
  const hx = h['x-real-ip'] || h['X-Real-IP']
  if (hx) return hx
  const ctx = event && event.requestContext
  if (ctx && ctx.sourceIp) return String(ctx.sourceIp)
  return 'unknown'
}

// 只存 IP 的哈希，方便计数但不留访客明文地址
function ipKey(ip) {
  return 'ip-' + sha256('gh-guard|' + ip).slice(0, 20)
}

async function guardRead(key) {
  try {
    const r = await db.collection(GUARD_COLL).doc(key).get()
    return (r && r.data) || null
  } catch (e) {
    return null
  }
}

async function guardWrite(key, data) {
  try {
    await db.collection(GUARD_COLL).doc(key).set({ data: data })
    return true
  } catch (e) {
    // 集合不存在：建一次再写
    try { await db.createCollection(GUARD_COLL) } catch (e2) {}
    try {
      await db.collection(GUARD_COLL).doc(key).set({ data: data })
      return true
    } catch (e3) {
      console.warn('[admin-api] 限流计数写入失败：', e3.message)
      return false
    }
  }
}

function failWindow(doc) {
  if (!doc) return 0
  const last = Number(doc.lastFailAt || 0)
  if (!last || Date.now() - last > GLOBAL_WINDOW_MS) return 0
  return Number(doc.fails || 0)
}

async function guardState(ip) {
  const now = Date.now()
  const g = await guardRead('global')
  if (g && Number(g.lockedUntil || 0) > now) {
    return { locked: true, scope: 'global', retryAfter: Math.ceil((Number(g.lockedUntil) - now) / 1000) }
  }
  const st = await guardRead(ipKey(ip))
  if (st && Number(st.lockedUntil || 0) > now) {
    return { locked: true, scope: 'ip', retryAfter: Math.ceil((Number(st.lockedUntil) - now) / 1000) }
  }
  const fails = failWindow(st)
  return { locked: false, fails: fails, remain: Math.max(0, FAIL_THRESHOLD - fails), threshold: FAIL_THRESHOLD }
}

async function guardFail(ip) {
  const now = Date.now()
  const key = ipKey(ip)
  const st = await guardRead(key)
  const fails = failWindow(st) + 1
  let lockedUntil = 0
  if (fails >= FAIL_THRESHOLD) {
    const ms = Math.min(LOCK_MAX_MS, LOCK_BASE_MS * Math.pow(2, fails - FAIL_THRESHOLD))
    lockedUntil = now + ms
  }
  await guardWrite(key, { fails: fails, lastFailAt: now, lockedUntil: lockedUntil, ipHash: key })

  const g = await guardRead('global')
  const gFails = failWindow(g) + 1
  let gLock = 0
  if (gFails >= GLOBAL_FAIL_MAX) gLock = now + GLOBAL_LOCK_MS
  await guardWrite('global', { fails: gFails, lastFailAt: now, lockedUntil: gLock })

  return {
    fails: fails,
    lockedUntil: lockedUntil,
    retryAfter: lockedUntil ? Math.ceil((lockedUntil - now) / 1000) : 0,
    globalLockedUntil: gLock,
    globalRetryAfter: gLock ? Math.ceil((gLock - now) / 1000) : 0
  }
}

async function guardReset(ip) {
  await guardWrite(ipKey(ip), { fails: 0, lastFailAt: 0, lockedUntil: 0 })
}

/* ==================== 审计日志 ==================== */

// add 到不存在的集合会报错：建一次再写，避免每次都要先手动建集合
async function addWithEnsure(coll, data) {
  try {
    return await db.collection(coll).add({ data: data })
  } catch (e) {
    if (!/not exist|not found|DATABASE_COLLECTION_NOT_EXIST/i.test(String(e && e.message))) throw e
    await db.createCollection(coll).catch(function () {})
    return await db.collection(coll).add({ data: data })
  }
}

/* ==================== 删除墓碑 ==================== */

// 兼容不同 SDK 版本的删除返回结构：{ stats: { removed } } / { removed } / { deleted }
function removedCount(r) {
  if (!r) return 0
  if (r.stats && typeof r.stats.removed === 'number') return r.stats.removed
  if (typeof r.removed === 'number') return r.removed
  if (typeof r.deleted === 'number') return r.deleted
  return 0
}

// 幂等写墓碑；集合不存在时建一次再写。写失败只告警，不阻断删除主流程
async function setWithEnsure(coll, id, data) {
  try {
    await db.collection(coll).doc(id).set({ data: data })
    return true
  } catch (e) {
    try { await db.createCollection(coll) } catch (e2) {}
    try {
      await db.collection(coll).doc(id).set({ data: data })
      return true
    } catch (e3) {
      console.warn('[admin-api] 删除墓碑写入失败：', e3.message)
      return false
    }
  }
}

// 重新创建同 ID 角色时撤销墓碑，否则新角色会被小程序继续过滤
async function clearTomb(id) {
  try { await db.collection(TOMB_COLL).doc(id).remove() } catch (e) {}
}

// 读取全部墓碑；集合不存在（还没删过任何角色）时返回空数组
async function readDeleted() {
  try {
    const r = await db.collection(TOMB_COLL).limit(1000).get()
    return (r.data || []).map(function (d) {
      return { id: String(d._id || d.charId || ''), name: String(d.name || '') }
    }).filter(function (d) { return d.id })
  } catch (e) {
    return []
  }
}

/**
 * 写审计日志。只记录「有副作用」的动作与登录尝试，不记录读操作，避免日志被刷爆。
 * 写失败不影响业务（日志是旁路），只在控制台告警。
 */
async function writeLog(entry) {
  const doc = {
    at: Date.now(),
    action: String(entry.action || '').slice(0, 40),
    result: String(entry.result || 'ok').slice(0, 12),
    ip: String(entry.ip || '').slice(0, 60),
    target: String(entry.target || '').slice(0, 80),
    detail: String(entry.detail || '').slice(0, 300),
    ua: String(entry.ua || '').slice(0, 120)
  }
  const ctxOp = (REQ_CTX.getStore() || {}).op || {}
  doc.operator = String(entry.operator || ctxOp.username || ctxOp.uid || 'system').slice(0, 40)
  doc.operatorUid = String(entry.operatorUid || ctxOp.uid || '').slice(0, 60)
  doc.operatorRole = String(entry.operatorRole || ctxOp.role || '').slice(0, 12)
  try {
    await addWithEnsure(LOG_COLL, doc)
  } catch (e) {
    console.warn('[admin-api] 审计日志写入失败：', e.message)
  }
}

// 日志超量时淘汰最旧的（在「看日志」时顺手做，不影响写路径）
async function pruneLogs() {
  try {
    const c = await db.collection(LOG_COLL).count()
    const total = Number((c && c.total) || 0)
    if (total <= LOG_KEEP + 100) return 0
    const over = total - LOG_KEEP
    const old = await db.collection(LOG_COLL).orderBy('at', 'asc').limit(Math.min(over, 200)).get()
    const ids = ((old && old.data) || []).map(function (d) { return d._id })
    if (!ids.length) return 0
    await db.collection(LOG_COLL).where({ _id: db.command.in(ids) }).remove()
    return ids.length
  } catch (e) {
    return 0
  }
}

// 白名单过滤 + 校验；抛错即返回给前端
function pickPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('字段数据格式错误')
  }
  const data = {}
  Object.keys(STR_FIELDS).forEach(function (k) {
    if (patch[k] === undefined) return
    let v = patch[k]
    if (v === null) v = ''
    v = String(v).trim()
    if (v.length > STR_FIELDS[k]) {
      throw new Error('字段 ' + k + ' 过长（上限 ' + STR_FIELDS[k] + ' 字）')
    }
    data[k] = v
  })
  ARR_FIELDS.forEach(function (k) {
    if (patch[k] === undefined) return
    if (!Array.isArray(patch[k])) throw new Error('字段 ' + k + ' 必须是数组')
    if (patch[k].length > 30) throw new Error('字段 ' + k + ' 条目过多（上限 30）')
    if (k === 'positions') {
      // positions 是对象数组 [{school, position, via}]（「定位切换」表格），
      // 早期统一 String(v) 会把对象写成 "[object Object]" 存进库，必须按对象处理。
      data[k] = patch[k].map(function (v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return null
        return {
          school: String(v.school || '').trim().slice(0, 60),
          position: String(v.position || '').trim().slice(0, 60),
          via: String(v.via || '').trim().slice(0, 100)
        }
      }).filter(function (v) { return v && v.school })
    } else {
      data[k] = patch[k].map(function (v) { return String(v || '').trim() }).filter(Boolean)
    }
  })
  if (patch.guide !== undefined) {
    if (!patch.guide || typeof patch.guide !== 'object' || Array.isArray(patch.guide)) {
      throw new Error('攻略数据格式错误')
    }
    if (JSON.stringify(patch.guide).length > 100 * 1024) {
      throw new Error('攻略内容超过 100KB，请精简')
    }
    data.guide = patch.guide
  }
  if (patch.rarity !== undefined) {
    const r = Number(patch.rarity)
    if (!(r === 4 || r === 5)) throw new Error('稀有度只能是 4 或 5')
    data.rarity = r
  }
  if (patch.status !== undefined) {
    if (STATUSES.indexOf(patch.status) < 0) throw new Error('状态值不合法')
    data.status = patch.status
  }
  if (data.element && ELEMENTS.indexOf(data.element) < 0) {
    throw new Error('元素只能是：' + ELEMENTS.join(' / '))
  }
  if (data.name !== undefined && !data.name) {
    throw new Error('角色名不能为空')
  }
  return data
}

// 新口令强度校验：返回空串表示通过，否则返回给用户看的原因
function checkNewPwd(pwd, oldPwd) {
  const p = String(pwd || '')
  if (p.length < MIN_PWD_LEN) return '新口令至少 ' + MIN_PWD_LEN + ' 位'
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return '新口令要同时包含字母和数字'
  if (p === String(oldPwd || '')) return '新口令不能和当前口令一样'
  if (WEAK_PWDS.indexOf(p.toLowerCase()) >= 0) return '这个口令太常见了，换一个'
  if (/^(.)\1+$/.test(p)) return '新口令不能是同一个字符重复'
  return ''
}

async function handleAction(event) {
  const action = String(event.action || '')

  try {
    // ---------- 连通性探测（不需要口令，只回版本信息） ----------
    if (action === 'ping') {
      return {
        code: 0,
        data: {
          env: ENV_ID, api: 'admin-api', http: true, sec: 2,
          ttl: TOKEN_TTL_MS, minPwdLen: MIN_PWD_LEN,
          time: Date.now()
        }
      }
    }

    // ---------- 登录（带失败限流 + 审计） ----------
    if (action === 'login') {
      const ip = ipOf(event)
      const ua = ((event.headers || {})['user-agent'] || (event.headers || {})['User-Agent'] || '')

      const g = await guardState(ip)
      if (g.locked) {
        const min = Math.max(1, Math.ceil(g.retryAfter / 60))
        return {
          code: 429,
          msg: '尝试次数过多，已锁定，请 ' + min + ' 分钟后再试',
          data: { retryAfter: g.retryAfter, scope: g.scope }
        }
      }

      // 两种登录方式：
      //   1) 只传 password → 超管口令（owner 兜底，永远有效，防止账号被清空后锁死）
      //   2) username + password → admin_accounts 里的独立账号
      const uname = String(event.username || '').trim()
      let identity = null
      if (uname) {
        const doc = await verifyAdminAccount(uname, event.password)
        if (doc) {
          identity = { uid: 'adm_' + doc._id, role: doc.role === ROLE_OWNER ? ROLE_OWNER : ROLE_ADMIN, username: doc.username }
          await db.collection(ADMIN_COLL).doc(doc._id).update({ data: { lastLoginAt: Date.now() } }).catch(function () {})
        }
      } else if (await verifyPassword(event.password)) {
        identity = ownerIdentity()
      }

      if (!identity) {
        const st = await guardFail(ip)
        await writeLog({ action: 'login', result: 'fail', ip: ip, ua: ua, detail: uname ? '账号或口令错误（' + uname + '）' : '口令错误' })
        if (st.lockedUntil || st.globalLockedUntil) {
          const sec = st.retryAfter || st.globalRetryAfter
          const min = Math.max(1, Math.ceil(sec / 60))
          return {
            code: 429,
            msg: '口令错误次数过多，已锁定 ' + min + ' 分钟',
            data: { retryAfter: sec, fails: st.fails, scope: st.lockedUntil ? 'ip' : 'global' }
          }
        }
        const remain = Math.max(0, FAIL_THRESHOLD - st.fails)
        return {
          code: 401,
          msg: remain > 0 ? '口令不正确，还可尝试 ' + remain + ' 次' : '口令不正确',
          data: { fails: st.fails, remain: remain }
        }
      }

      const store = REQ_CTX.getStore()
      if (store) store.op = identity
      await guardReset(ip)
      const cfg = await loadCfg()
      const tk = await mintToken(cfg, identity)
      await writeLog({
        action: 'login', result: 'ok', ip: ip, ua: ua,
        operator: identity.username, operatorUid: identity.uid, operatorRole: identity.role,
        detail: uname ? '账号登录' : (pwdIsWeak(cfg) ? '超管口令（默认口令）' : '超管口令')
      })
      return {
        code: 0,
        data: {
          token: tk.token,
          expiresAt: tk.expiresAt,
          ttl: tk.ttl,
          version: tk.version,
          weak: tk.weak,
          identity: identity,
          env: cloud.DYNAMIC_CURRENT_ENV
        }
      }
    }

    // 以下动作全部需要有效 token
    const auth = await checkToken(event)
    if (!auth.ok) {
      return { code: 401, msg: auth.msg || '登录已失效，请重新输入口令', data: { relock: true } }
    }
    const store = REQ_CTX.getStore()
    if (store) store.op = auth.identity
    const ip = ipOf(event)
    const ua = ((event.headers || {})['user-agent'] || (event.headers || {})['User-Agent'] || '')

    // ---------- 安全状态（给「安全中心」页签用） ----------
    if (action === 'securityStatus') {
      const cfg = await loadCfg()
      const st = await guardState(ip)
      let logCount = 0
      let lastFail = null
      try {
        const c = await db.collection(LOG_COLL).count()
        logCount = Number((c && c.total) || 0)
      } catch (e) {}
      try {
        const f = await db.collection(LOG_COLL)
          .where({ action: 'login', result: 'fail' })
          .orderBy('at', 'desc').limit(1).get()
        lastFail = ((f && f.data) || [])[0] || null
      } catch (e) {}

      return {
        code: 0,
        data: {
          weak: pwdIsWeak(cfg),
          pwdSetAt: Number(cfg.adminPwdAt || 0),
          expiresAt: auth.expiresAt,
          remainMs: auth.remainMs,
          nearExpire: !!auth.nearExpire,
          ttl: TOKEN_TTL_MS,
          tokenVersion: Number(cfg.tokenVersion || 0),
          locked: !!st.locked,
          lockRemain: st.retryAfter || 0,
          fails: st.fails || 0,
          threshold: FAIL_THRESHOLD,
          minPwdLen: MIN_PWD_LEN,
          logCount: logCount,
          lastFail: lastFail ? { at: lastFail.at, ip: lastFail.ip } : null,
          ip: ip
        }
      }
    }

    // ---------- 修改口令（改完旧 token 全部作废，换新 token） ----------
    if (action === 'changePassword') {
      const oldP = String(event.oldPassword || '')
      const newP = String(event.newPassword || '')

      if (!await verifyPassword(oldP)) {
        const st = await guardFail(ip)
        await writeLog({ action: 'changePassword', result: 'fail', ip: ip, ua: ua, detail: '当前口令错误' })
        return {
          code: 401,
          msg: '当前口令不正确' + (st.lockedUntil ? '，已临时锁定' : ''),
          data: { fails: st.fails, retryAfter: st.retryAfter }
        }
      }

      const bad = checkNewPwd(newP, oldP)
      if (bad) return { code: 400, msg: bad }

      const cfg = await loadCfg()
      const salt = crypto.randomBytes(16).toString('hex')
      const patch = {
        adminPasswordHash: scryptHex(newP, salt),
        adminPwdSalt: salt,
        adminPwdAt: Date.now(),
        adminPassword: '',   // 清掉可能残留的明文
        tokenVersion: Number(cfg.tokenVersion || 0) + 1,
        updateTime: db.serverDate()
      }
      try {
        if (cfg._id) await db.collection('config').doc(cfg._id).update({ data: patch })
        else await addWithEnsure('config', Object.assign({ createTime: db.serverDate() }, patch))
      } catch (e) {
        return { code: 500, msg: '写入失败：' + e.message }
      }

      await guardReset(ip)
      const tk = await mintToken(await loadCfg(), auth.identity)
      await writeLog({ action: 'changePassword', result: 'ok', ip: ip, ua: ua, detail: '口令已更新，其它会话失效' })
      return {
        code: 0,
        msg: '口令已更新，其它会话全部失效',
        data: { token: tk.token, expiresAt: tk.expiresAt, weak: false }
      }
    }

    // ---------- 全部下线（版本号 +1，所有旧 token 立刻失效） ----------
    if (action === 'revokeAll') {
      const cfg = await loadCfg()
      const patch = { tokenVersion: Number(cfg.tokenVersion || 0) + 1, updateTime: db.serverDate() }
      try {
        if (cfg._id) await db.collection('config').doc(cfg._id).update({ data: patch })
        else await addWithEnsure('config', Object.assign({ createTime: db.serverDate() }, patch))
      } catch (e) {
        return { code: 500, msg: '写入失败：' + e.message }
      }

      const tk = await mintToken(await loadCfg(), auth.identity)
      await writeLog({ action: 'revokeAll', result: 'ok', ip: ip, ua: ua, detail: '其余会话已强制下线' })
      return {
        code: 0,
        msg: '其它会话已全部下线，当前会话保持登录',
        data: { token: tk.token, expiresAt: tk.expiresAt }
      }
    }

    // ---------- 退出（token 是签名令牌，服务端只记一笔，客户端自己清） ----------
    if (action === 'logout') {
      await writeLog({ action: 'logout', result: 'ok', ip: ip, ua: ua })
      return { code: 0, msg: '已退出' }
    }

    // ---------- 审计日志 ----------
    if (action === 'logs') {
      const limit = Math.min(LOG_LIST_MAX, Math.max(1, Number(event.limit) || 60))
      let list = []
      try {
        const r = await db.collection(LOG_COLL).orderBy('at', 'desc').limit(limit).get()
        list = (r && r.data) || []
      } catch (e) {
        try {
          const r2 = await db.collection(LOG_COLL).limit(limit).get()
          list = ((r2 && r2.data) || [])
            .sort(function (a, b) { return (b.at || 0) - (a.at || 0) })
            .slice(0, limit)
        } catch (e2) { list = [] }
      }
      const pruned = await pruneLogs()
      return { code: 0, data: { list: list, keep: LOG_KEEP, pruned: pruned } }
    }

    // ---------- 清空日志 ----------
    if (action === 'clearLogs') {
      let removed = 0
      try {
        const r = await db.collection(LOG_COLL).where({ at: db.command.gte(0) }).remove()
        removed = Number((r && r.stats && r.stats.removed) || 0)
      } catch (e) {
        return { code: 500, msg: '清空失败：' + e.message }
      }
      await writeLog({ action: 'clearLogs', result: 'ok', ip: ip, ua: ua, detail: '清空 ' + removed + ' 条' })
      return { code: 0, msg: '日志已清空', removed: removed }
    }

    // ---------- 网页后台上传（base64 → 云存储） ----------
    if (action === 'upload') {
      const cloudPath = String(event.cloudPath || '').replace(/^\/+/, '')
      const b64 = String(event.base64 || '')
      if (!cloudPath) return { code: 400, msg: '缺少 cloudPath' }
      if (cloudPath.indexOf('..') >= 0 || !/^[\w\-./]+$/.test(cloudPath)) {
        return { code: 400, msg: '路径含非法字符' }
      }
      if (cloudPath.indexOf(UPLOAD_PREFIX) !== 0) {
        return { code: 400, msg: '只允许上传到 ' + UPLOAD_PREFIX + ' 目录下' }
      }
      if (!b64) return { code: 400, msg: '文件内容为空' }

      const buf = Buffer.from(b64, 'base64')
      if (!buf.length) return { code: 400, msg: '文件内容解析失败' }
      if (buf.length > UPLOAD_MAX_BYTES) {
        return { code: 413, msg: '文件过大（' + (buf.length / 1048576).toFixed(1) + 'MB），上限 6MB，请先压缩' }
      }

      const up = await cloud.uploadFile({ cloudPath: cloudPath, fileContent: buf })
      await writeLog({ action: 'upload', ip: ip, ua: ua, target: cloudPath, detail: (buf.length / 1024).toFixed(0) + ' KB' })
      return {
        code: 0,
        data: { fileID: up.fileID, size: buf.length, cloudPath: cloudPath }
      }
    }

    // ---------- 批量换临时链接（给后台预览已有图片用） ----------
    if (action === 'tempUrls') {
      const list = (Array.isArray(event.fileIDs) ? event.fileIDs : [])
        .filter(function (v) { return typeof v === 'string' && /^cloud:\/\//.test(v) })
        .slice(0, 50)
      if (!list.length) return { code: 0, data: { map: {} } }

      const res = await cloud.getTempFileURL({ fileList: list })
      const map = {}
      ;((res && res.fileList) || []).forEach(function (f) {
        if (f.status === 0 && f.tempFileURL) map[f.fileID] = f.tempFileURL
      })
      return { code: 0, data: { map: map } }
    }

    // ---------- 删除云存储文件（只允许 images/ 下） ----------
    if (action === 'deleteFile') {
      const fileID = String(event.fileID || '')
      if (!/^cloud:\/\/[^/]+\/images\//.test(fileID)) {
        return { code: 400, msg: '只允许删除 images/ 目录下的文件' }
      }
      const res = await cloud.deleteFile({ fileList: [fileID] }).catch(function (e) {
        return { fileList: [{ status: -1, errMsg: (e && e.message) || '调用失败' }] }
      })
      const f = ((res && res.fileList) || [])[0] || {}
      if (f.status !== 0) return { code: 500, msg: '删除失败：' + (f.errMsg || '未知原因') }
      await writeLog({ action: 'deleteFile', ip: ip, ua: ua, target: fileID.replace(CLOUD_PREFIX, '') })
      return { code: 0, msg: '已删除', fileID: fileID }
    }

    // ---------- 统计 ----------
    if (action === 'overview') {
      const all = await db.collection('characters').limit(200).get()
      const list = all.data || []
      return {
        code: 0,
        data: {
          total: list.length,
          published: list.filter(function (d) { return d.status === 'published' }).length,
          withGuide: list.filter(function (d) { return d.guide && Object.keys(d.guide).length }).length
        }
      }
    }

    // ---------- 角色列表 ----------
    if (action === 'listChars') {
      const all = await db.collection('characters').limit(200).get()
      const deleted = await readDeleted()
      const delIds = new Set(deleted.map(function (d) { return d.id }))
      const kw = String(event.keyword || '').trim().toLowerCase()
      const list = (all.data || [])
        .filter(function (d) { return !delIds.has(String(d._id)) })
        .map(function (d) {
          return {
            _id: d._id,
            name: d.name || '',
            nameEn: d.nameEn || '',
            rarity: d.rarity || 0,
            element: d.element || '',
            faction: d.faction || '',
            position: d.position || '',
            spiritName: d.spiritName || '',
            status: d.status || '',
            cover: d.cover || '',
            portrait: d.portrait || '',
            hasGuide: !!(d.guide && Object.keys(d.guide).length),
            guideTime: d.guideUpdateTime || null,
            updateTime: d.updateTime || null
          }
        })
        .filter(function (d) {
          if (!kw) return true
          return [d._id, d.name, d.nameEn, d.spiritName, d.faction, d.position]
            .join(' ').toLowerCase().indexOf(kw) >= 0
        })
      // 内存排序：已发布优先，其次稀有度、名称（避免依赖复合索引）
      list.sort(function (a, b) {
        const pa = a.status === 'published' ? 0 : 1
        const pb = b.status === 'published' ? 0 : 1
        if (pa !== pb) return pa - pb
        if ((b.rarity || 0) !== (a.rarity || 0)) return (b.rarity || 0) - (a.rarity || 0)
        return String(a.name).localeCompare(String(b.name), 'zh')
      })
      return { code: 0, data: list }
    }

    // ---------- 单个角色 ----------
    if (action === 'getChar') {
      const id = String(event.id || '').trim()
      if (!id) return { code: 400, msg: '缺少角色 ID' }
      const res = await db.collection('characters').doc(id).get().catch(function () { return null })
      if (!res || !res.data) return { code: 404, msg: '角色不存在' }
      return { code: 0, data: res.data }
    }

    // ---------- 保存 ----------
    if (action === 'saveChar') {
      const id = String(event.id || '').trim()
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) {
        return { code: 400, msg: '角色 ID 只能用小写字母、数字、下划线、连字符（2-40 位）' }
      }
      let data
      try {
        data = pickPatch(event.patch)
      } catch (e) {
        return { code: 400, msg: e.message }
      }
      if (!Object.keys(data).length) return { code: 400, msg: '没有可保存的字段' }
      data.updateTime = db.serverDate()

      const exist = await db.collection('characters').doc(id).get().catch(function () { return null })
      if (!exist || !exist.data) {
        const doc = Object.assign({
          _id: id,
          name: data.name || id,
          status: data.status || 'draft',
          createTime: db.serverDate(),
          source: 'admin-web'
        }, data)
        await db.collection('characters').add({ data: doc })
        await clearTomb(id)   // 重建同名 ID 的角色，撤销之前的下架标记
        await writeLog({ action: 'saveChar', ip: ip, ua: ua, target: id, detail: '新建 ' + (data.name || id) })
        return { code: 0, msg: '已新建角色', created: true }
      }
      await db.collection('characters').doc(id).update({ data: data })
      await clearTomb(id)
      await writeLog({
        action: 'saveChar', ip: ip, ua: ua, target: id,
        detail: '更新字段：' + Object.keys(data).filter(function (k) { return k !== 'updateTime' }).join(',')
      })
      return { code: 0, msg: '已保存', updated: true }
    }

    // ---------- 删除 ----------
    if (action === 'deleteChar') {
      const id = String(event.id || '').trim()
      if (!id) return { code: 400, msg: '缺少角色 ID' }
      // 用户输入可能带首尾空格，trim 后再比对，避免「明明输对了却删不掉」
      if (String(event.confirmId || '').trim() !== id) {
        return { code: 400, msg: '二次确认不匹配，已取消删除' }
      }

      // 先取一次名字：小程序本地 MOCK 按名字兜底，墓碑里要带上
      const exist = await db.collection('characters').doc(id).get().catch(function () { return null })
      const name = (exist && exist.data && exist.data.name) || ''
      const existed = !!(exist && exist.data)

      let res = await db.collection('characters').doc(id).remove().catch(function (e) { return { err: e } })
      if (res && res.err) {
        // doc().remove() 偶发因 _id 类型不匹配删不掉，改用 where 再试一次
        res = await db.collection('characters').where({ _id: id }).remove().catch(function (e) { return { err: e } })
      }
      if (res && res.err) {
        return { code: 500, msg: '删除失败：' + res.err.message }
      }
      const removed = removedCount(res)

      // 文档确实还在、却一条都没删掉：不能谎报成功，也不能写墓碑
      // （否则云端仍有数据，后台列表却看不见，造成数据不一致）
      if (existed && removed === 0) {
        return { code: 500, msg: '删除未生效（云端文档仍存在），请重试；如持续失败请检查集合权限' }
      }

      // 写墓碑：小程序端据此过滤内置 MOCK / 列表缓存，做到「删了就真的不再出现」
      const tombOk = await setWithEnsure(TOMB_COLL, id, {
        charId: id, name: name, at: Date.now(), by: 'admin-web'
      })
      await writeLog({
        action: 'deleteChar', ip: ip, ua: ua, target: id,
        detail: '删除角色条目' + (name ? '（' + name + '）' : '') + (tombOk ? '' : '；墓碑写入失败')
      })
      return {
        code: 0,
        msg: existed ? '已删除' : '该角色已不存在，已同步下架状态',
        removed: removed,
        tombstoned: tombOk,
        name: name
      }
    }

    // ---------- 数据体检：扫描图片字段 ----------
    if (action === 'audit') {
      const cols = await Promise.all(AUDIT_COLLECTIONS.map(function (name) {
        return db.collection(name).limit(200).get()
          .then(function (r) { return { name: name, docs: r.data || [], ok: true } })
          .catch(function (e) { return { name: name, docs: [], ok: false, err: (e && e.message) || '' } })
      }))

      const issues = []
      const summary = {
        docs: 0, collections: 0, local: 0, placeholder: 0, empty: 0,
        missingCollections: [], byCollection: {}
      }

      cols.forEach(function (c) {
        if (!c.ok) { summary.missingCollections.push(c.name); return }
        summary.collections++
        summary.docs += c.docs.length
        const perCol = { docs: c.docs.length, local: 0, placeholder: 0, empty: 0 }

        c.docs.forEach(function (d) {
          const label = d.name || d.title || d._id
          const imgs = []
          walkImages(d, '', imgs, 0)

          imgs.forEach(function (it) {
            const t = classifyImg(it.value)
            if (t === 'local' || t === 'placeholder') {
              issues.push({
                col: c.name, id: d._id, name: label,
                field: it.field, value: it.value, type: t
              })
              perCol[t]++
              summary[t]++
            }
          })

          const req = REQUIRED_IMG[c.name] || []
          req.forEach(function (f) {
            const v = d[f]
            if (!v) {
              issues.push({ col: c.name, id: d._id, name: label, field: f, value: '', type: 'empty' })
              perCol.empty++
              summary.empty++
            }
          })
        })

        summary.byCollection[c.name] = perCol
      })

      // 空图最严重（页面直接空白）→ 包内路径（会 404）→ 占位图
      const RANK = { empty: 0, local: 1, placeholder: 2 }
      issues.sort(function (a, b) {
        const d = RANK[a.type] - RANK[b.type]
        if (d) return d
        const c = String(a.col).localeCompare(String(b.col))
        return c || String(a.name).localeCompare(String(b.name), 'zh')
      })

      return {
        code: 0,
        data: {
          summary: summary,
          issues: issues.slice(0, 500),
          truncated: issues.length > 500,
          total: issues.length
        }
      }
    }

    // ---------- 数据体检：校验 fileID 是否真实存在 ----------
    if (action === 'auditVerify') {
      const list = (Array.isArray(event.fileIDs) ? event.fileIDs : [])
        .filter(function (v) { return typeof v === 'string' && /^cloud:\/\//.test(v) })
        .slice(0, 50)
      if (!list.length) return { code: 0, data: { checked: 0, missing: [] } }

      const res = await cloud.getTempFileURL({ fileList: list })
      const missing = ((res && res.fileList) || [])
        .filter(function (f) { return f.status !== 0 })
        .map(function (f) { return f.fileID })
      return { code: 0, data: { checked: list.length, missing: missing } }
    }

    // ---------- 数据体检：一键修复（仅包内路径 → 云存储） ----------
    if (action === 'auditFix') {
      const col = String(event.col || '')
      const id = String(event.id || '')
      const field = String(event.field || '')
      const value = String(event.value || '')

      if (AUDIT_COLLECTIONS.indexOf(col) < 0) return { code: 400, msg: '不支持的集合：' + col }
      if (!id) return { code: 400, msg: '缺少文档 ID' }
      if (!field) return { code: 400, msg: '缺少字段名' }
      // 嵌套字段（guide.xxx / images[0]）用点号更新会被当成字面 key，风险高，交给人工
      if (/[.\[]/.test(field)) {
        return { code: 400, msg: '嵌套字段（' + field + '）暂不支持自动修复，请在角色词条页手动改' }
      }
      if (!/^\/images\//.test(value)) {
        return { code: 400, msg: '只支持把包内路径（/images/...）改为云存储路径' }
      }

      const fileID = CLOUD_PREFIX + value.replace(/^\/+/, '')
      const patch = {}
      patch[field] = fileID
      patch.updateTime = db.serverDate()

      const res = await db.collection(col).doc(id).update({ data: patch }).catch(function (e) {
        return { err: e }
      })
      if (res && res.err) return { code: 500, msg: '写入失败：' + res.err.message }
      await writeLog({ action: 'auditFix', ip: ip, ua: ua, target: col + '/' + id + '.' + field, detail: value + ' → cloud://' })
      return { code: 0, msg: '已修复', from: value, to: fileID, updated: (res && res.stats && res.stats.updated) || 0 }
    }

    // ---------- 运营管理（账号 / 小程序名单 / 兑换码 / 活动 / 工单 / 投稿 / 灰度 / 同步） ----------
    const ops = createOps({
      db: db, cloud: cloud, writeLog: writeLog, loadCfg: loadCfg,
      addWithEnsure: addWithEnsure, checkNewPwd: checkNewPwd, ADMIN_COLL: ADMIN_COLL
    })
    const opsResult = await ops(action, event, auth, ip, ua)
    if (opsResult) return opsResult

    return { code: 400, msg: '未知操作：' + action }
  } catch (err) {
    console.error('[admin-api]', action, err)
    return { code: 500, msg: '服务器错误：' + (err.message || err) }
  }
}

// 允许跨域调用本接口的来源。命中的才回 ACAO 头，其余来源浏览器读不到响应
function isAllowedOrigin(origin) {
  const o = String(origin || '')
  if (!o) return false
  if (o === 'null') return true   // 本地双击打开（file://）时浏览器给的就是 null
  return CORS_ORIGIN_RULES.some(function (re) { return re.test(o) })
}

function corsHeaders(origin) {
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer'
  }
  if (origin && isAllowedOrigin(origin)) h['Access-Control-Allow-Origin'] = origin
  return h
}

/**
 * 入口：同时支持两种调用方式
 *   1) 小程序 / JS-SDK 的 callFunction —— event 就是业务参数
 *   2) HTTP 网关（云函数 HTTP 访问服务）—— event 带 httpMethod/body，需解析并按 HTTP 响应返回
 */
exports.main = async (event, context) => {
  event = event || {}
  const isHttp = !!(event.httpMethod || event.requestContext || typeof event.body === 'string')
  if (!isHttp) return REQ_CTX.run({}, function () { return handleAction(event) })

  const headers = event.headers || {}
  const origin = headers.origin || headers.Origin || ''
  const hdrs = corsHeaders(origin)

  const method = String(event.httpMethod || 'POST').toUpperCase()
  if (method === 'OPTIONS') return { statusCode: 204, headers: hdrs, body: '' }

  // 非白名单来源直接拒绝写操作前的读取，避免被第三方站点借用浏览器身份
  if (origin && !isAllowedOrigin(origin)) {
    return {
      statusCode: 403,
      headers: hdrs,
      body: JSON.stringify({ code: 403, msg: '来源不在白名单：' + String(origin).slice(0, 80) })
    }
  }

  let payload = {}
  try {
    let raw = event.body || '{}'
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8')
    payload = JSON.parse(raw)
  } catch (e) {
    return { statusCode: 200, headers: hdrs, body: JSON.stringify({ code: 400, msg: '请求体不是合法 JSON' }) }
  }

  // 把网络层信息透给业务（限流按 IP、日志记 UA）
  payload.headers = headers
  if (!payload.ip && event.requestContext && event.requestContext.sourceIp) {
    payload.requestContext = event.requestContext
  }

  const result = await REQ_CTX.run({}, function () { return handleAction(payload) })
  return { statusCode: 200, headers: hdrs, body: JSON.stringify(result) }
}
