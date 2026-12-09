/**
 * 云函数：admin-api
 * 网页运营后台（admin/image-admin.html）专用接口
 *
 * 鉴权：口令换 token
 *   - 口令取 config.adminPassword，未配置时用 DEFAULT_ADMIN_PWD
 *   - token = sha256(口令 + '|' + 固定盐)，改口令即让旧 token 全部失效
 *   - 每次请求带 token，服务端重算比对（浏览器里不存明文口令）
 *
 * 能力：
 *   login      口令换 token
 *   overview   角色总数 / 已发布 / 有攻略 等基础统计
 *   listChars  角色列表（精简字段 + 是否有攻略）
 *   getChar    单个角色完整文档
 *   saveChar   白名单字段更新；文档不存在时自动创建
 *   deleteChar 删除角色（需二次确认参数 confirmId === id）
 */
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 默认口令：可在云数据库 config 集合的 adminPassword 字段覆盖（改后即时生效，无需重新部署）
const DEFAULT_ADMIN_PWD = 'Guihuan@2026'
const TOKEN_SALT = 'guihuan-admin-v1'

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

function sign(pwd) {
  return crypto.createHash('sha256').update(String(pwd) + '|' + TOKEN_SALT).digest('hex')
}

async function getAdminPwd() {
  try {
    const r = await db.collection('config').limit(1).get()
    const cfg = (r.data && r.data[0]) || {}
    return String(cfg.adminPassword || DEFAULT_ADMIN_PWD)
  } catch (e) {
    return DEFAULT_ADMIN_PWD
  }
}

async function authed(event) {
  const token = String(event.token || '')
  if (!token) return false
  const pwd = await getAdminPwd()
  return token === sign(pwd)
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
    data[k] = patch[k].map(function (v) { return String(v || '').trim() }).filter(Boolean)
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

async function handleAction(event) {
  const action = String(event.action || '')

  try {
    // ---------- 连通性探测（不需要口令，只回版本信息） ----------
    if (action === 'ping') {
      return { code: 0, data: { env: ENV_ID, api: 'admin-api', http: true, time: Date.now() } }
    }

    // ---------- 登录 ----------
    if (action === 'login') {
      const pwd = await getAdminPwd()
      if (String(event.password || '') !== pwd) {
        return { code: 401, msg: '口令不正确' }
      }
      return { code: 0, data: { token: sign(pwd), env: cloud.DYNAMIC_CURRENT_ENV } }
    }

    // 以下动作全部需要 token
    if (!await authed(event)) {
      return { code: 401, msg: '登录已失效，请重新输入口令' }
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
      const kw = String(event.keyword || '').trim().toLowerCase()
      const list = (all.data || [])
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
        return { code: 0, msg: '已新建角色', created: true }
      }
      await db.collection('characters').doc(id).update({ data: data })
      return { code: 0, msg: '已保存', updated: true }
    }

    // ---------- 删除 ----------
    if (action === 'deleteChar') {
      const id = String(event.id || '').trim()
      if (!id) return { code: 400, msg: '缺少角色 ID' }
      if (String(event.confirmId || '') !== id) {
        return { code: 400, msg: '二次确认不匹配，已取消删除' }
      }
      const res = await db.collection('characters').doc(id).remove().catch(function (e) {
        return { removed: 0, err: e }
      })
      if (res.err) return { code: 500, msg: '删除失败：' + res.err.message }
      return { code: 0, msg: '已删除', removed: res.removed || 0 }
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
      return { code: 0, msg: '已修复', from: value, to: fileID, updated: (res && res.stats && res.stats.updated) || 0 }
    }

    return { code: 400, msg: '未知操作：' + action }
  } catch (err) {
    console.error('[admin-api]', action, err)
    return { code: 500, msg: '服务器错误：' + (err.message || err) }
  }
}

// CORS 头：后台可能是本地文件（file://）或任意域名，这里放开读权限
const CORS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
}

/**
 * 入口：同时支持两种调用方式
 *   1) 小程序 / JS-SDK 的 callFunction —— event 就是业务参数
 *   2) HTTP 网关（云函数 HTTP 访问服务）—— event 带 httpMethod/body，需解析并按 HTTP 响应返回
 */
exports.main = async (event, context) => {
  event = event || {}
  const isHttp = !!(event.httpMethod || event.requestContext || typeof event.body === 'string')
  if (!isHttp) return handleAction(event)

  const method = String(event.httpMethod || 'POST').toUpperCase()
  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' }

  let payload = {}
  try {
    let raw = event.body || '{}'
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8')
    payload = JSON.parse(raw)
  } catch (e) {
    return { statusCode: 200, headers: CORS, body: JSON.stringify({ code: 400, msg: '请求体不是合法 JSON' }) }
  }

  const result = await handleAction(payload)
  return { statusCode: 200, headers: CORS, body: JSON.stringify(result) }
}
