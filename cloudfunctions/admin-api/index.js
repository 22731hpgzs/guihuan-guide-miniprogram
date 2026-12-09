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

exports.main = async (event) => {
  const action = String(event.action || '')

  try {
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

    return { code: 400, msg: '未知操作：' + action }
  } catch (err) {
    console.error('[admin-api]', action, err)
    return { code: 500, msg: '服务器错误：' + (err.message || err) }
  }
}
