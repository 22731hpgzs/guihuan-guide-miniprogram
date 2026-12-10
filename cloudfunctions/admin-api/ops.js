/**
 * admin-api / ops.js
 * 运营管理模块：把小程序里管理员能做的事统一搬到网页运营后台。
 * 由 index.js 在 token 鉴权通过后调用；未命中的 action 返回 null。
 *
 * 设计要点：
 *   - 所有写操作都走云函数管理员权限，不依赖小程序 openid；
 *   - 每条写操作都写「按人审计」日志（operator / operatorUid / operatorRole）；
 *   - 管理员账号管理仅 owner（超管）可用，防止普通管理员自我提权；
 *   - 集合不存在、索引缺失都做降级，不让整个接口 500。
 */
const crypto = require('crypto')

function scryptHex(pwd, salt) {
  return crypto.scryptSync(String(pwd), String(salt), 32).toString('hex')
}

function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 200)
}

function num(v) {
  const n = Number(v)
  return isFinite(n) ? n : 0
}

module.exports = function createOps(ctx) {
  const db = ctx.db
  const cloud = ctx.cloud
  const writeLog = ctx.writeLog
  const loadCfg = ctx.loadCfg
  const addWithEnsure = ctx.addWithEnsure
  const checkNewPwd = ctx.checkNewPwd
  const ADMIN_COLL = ctx.ADMIN_COLL || 'admin_accounts'

  async function safeGet(query) {
    try { return await query.get() } catch (e) { return { data: [] } }
  }
  async function safeCount(coll) {
    try { const c = await db.collection(coll).count(); return Number((c && c.total) || 0) } catch (e) { return 0 }
  }
  function cfgList(cfg, key) {
    return Array.isArray(cfg[key]) ? cfg[key].slice() : []
  }
  async function setCfgList(cfg, key, list) {
    const patch = {}
    patch[key] = list
    patch.updateTime = db.serverDate()
    if (cfg._id) await db.collection('config').doc(cfg._id).update({ data: patch })
    else await addWithEnsure('config', Object.assign({ createTime: db.serverDate() }, patch))
  }
  async function findAdminByName(username) {
    try {
      const r = await db.collection(ADMIN_COLL).where({ username: username }).limit(1).get()
      return (r.data || [])[0] || null
    } catch (e) { return null }
  }

  return async function handleOps(action, event, auth, ip, ua) {
    const ident = (auth && auth.identity) || { uid: 'unknown', role: 'admin', username: 'unknown' }
    const isOwner = ident.role === 'owner'

    function log(act, target, detail, result) {
      return writeLog({
        action: act, result: result || 'ok', ip: ip, ua: ua,
        target: String(target || '').slice(0, 80), detail: String(detail || '').slice(0, 300),
        operator: ident.username, operatorUid: ident.uid, operatorRole: ident.role
      })
    }
    function ownerOnly() {
      return isOwner ? null : { code: 403, msg: '仅超级管理员可以管理管理员账号' }
    }

    // ==================== 当前登录身份 ====================
    if (action === 'whoami') {
      return { code: 0, data: { uid: ident.uid, username: ident.username, role: ident.role, isOwner: isOwner } }
    }

    // ==================== 运营总览 ====================
    if (action === 'opsOverview') {
      const cols = ['redeem_codes', 'activities', 'feedbacks', 'submissions', 'characters', 'news', 'pvs']
      const counts = {}
      for (let i = 0; i < cols.length; i++) counts[cols[i]] = await safeCount(cols[i])
      const cfg = await loadCfg()
      return {
        code: 0,
        data: {
          counts: counts,
          wxAdminCount: cfgList(cfg, 'adminOpenidList').length,
          grayCount: cfgList(cfg, 'grayUserList').length,
          adminAccountCount: await safeCount(ADMIN_COLL)
        }
      }
    }

    // ==================== 小程序管理员名单（openid） ====================
    if (action === 'listWxAdmins') {
      const cfg = await loadCfg()
      const list = cfgList(cfg, 'adminOpenidList')
      return { code: 0, data: { list: list, total: list.length } }
    }
    if (action === 'addWxAdmin') {
      const openid = str(event.openid, 100)
      if (!openid) return { code: 400, msg: '请输入 openid' }
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(openid)) return { code: 400, msg: 'openid 格式不正确' }
      const cfg = await loadCfg()
      const list = cfgList(cfg, 'adminOpenidList')
      if (list.indexOf(openid) >= 0) return { code: 0, msg: '该 openid 已是管理员', data: { total: list.length } }
      list.push(openid)
      await setCfgList(cfg, 'adminOpenidList', list)
      await log('addWxAdmin', openid, '新增小程序管理员 openid')
      return { code: 0, msg: '已添加', data: { total: list.length } }
    }
    if (action === 'removeWxAdmin') {
      const openid = str(event.openid, 100)
      if (!openid) return { code: 400, msg: '缺少 openid' }
      const cfg = await loadCfg()
      const list = cfgList(cfg, 'adminOpenidList').filter(function (x) { return x !== openid })
      await setCfgList(cfg, 'adminOpenidList', list)
      await log('removeWxAdmin', openid, '移除小程序管理员 openid')
      return { code: 0, msg: '已移除', data: { total: list.length } }
    }

    // ==================== 后台多管理员账号（仅 owner） ====================
    if (action === 'listAdmins') {
      const denied = ownerOnly(); if (denied) return denied
      const r = await safeGet(db.collection(ADMIN_COLL).limit(100))
      const list = (r.data || []).map(function (d) {
        return {
          id: d._id, username: d.username, role: d.role || 'admin',
          enabled: d.enabled !== false, createdAt: num(d.createdAt),
          lastLoginAt: num(d.lastLoginAt), createdBy: str(d.createdBy, 40)
        }
      })
      return { code: 0, data: { list: list, ownerBuiltin: true, total: list.length } }
    }
    if (action === 'addAdmin') {
      const denied = ownerOnly(); if (denied) return denied
      const username = str(event.username, 32).toLowerCase()
      const password = String(event.password || '')
      const role = event.role === 'owner' ? 'owner' : 'admin'
      if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return { code: 400, msg: '用户名需 3-32 位小写字母/数字/._-' }
      if (password.length < 10) return { code: 400, msg: '口令至少 10 位' }
      const bad = checkNewPwd(password, '')
      if (bad) return { code: 400, msg: bad }
      if (await findAdminByName(username)) return { code: 400, msg: '用户名已存在' }
      const salt = crypto.randomBytes(16).toString('hex')
      await addWithEnsure(ADMIN_COLL, {
        username: username, passwordHash: scryptHex(password, salt), salt: salt,
        role: role, enabled: true, createdAt: Date.now(), lastLoginAt: 0,
        createdBy: ident.username
      })
      await log('addAdmin', username, '新建后台管理员账号（' + role + '）')
      return { code: 0, msg: '账号已创建' }
    }
    if (action === 'updateAdmin') {
      const denied = ownerOnly(); if (denied) return denied
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少账号 ID' }
      const old = await db.collection(ADMIN_COLL).doc(id).get().catch(function () { return null })
      if (!old || !old.data) return { code: 404, msg: '账号不存在' }
      const patch = {}
      if (event.enabled !== undefined) patch.enabled = !!event.enabled
      if (event.role !== undefined) patch.role = event.role === 'owner' ? 'owner' : 'admin'
      if (event.password !== undefined && String(event.password)) {
        const p = String(event.password)
        const bad = checkNewPwd(p, '')
        if (bad) return { code: 400, msg: bad }
        const salt = crypto.randomBytes(16).toString('hex')
        patch.passwordHash = scryptHex(p, salt)
        patch.salt = salt
      }
      patch.updateTime = db.serverDate()
      await db.collection(ADMIN_COLL).doc(id).update({ data: patch })
      await log('updateAdmin', old.data.username, '更新管理员账号：' + Object.keys(patch).filter(function (k) { return k !== 'updateTime' }).join('/'))
      return { code: 0, msg: '账号已更新' }
    }
    if (action === 'removeAdmin') {
      const denied = ownerOnly(); if (denied) return denied
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少账号 ID' }
      const old = await db.collection(ADMIN_COLL).doc(id).get().catch(function () { return null })
      if (!old || !old.data) return { code: 404, msg: '账号不存在' }
      await db.collection(ADMIN_COLL).doc(id).remove()
      await log('removeAdmin', old.data.username, '删除后台管理员账号')
      return { code: 0, msg: '账号已删除' }
    }

    // ==================== 兑换码 ====================
    if (action === 'opsRedeemList') {
      const q = event.includeDeleted
        ? db.collection('redeem_codes')
        : db.collection('redeem_codes').where({ status: 'published' })
      const r = await safeGet(q.orderBy('createTime', 'desc').limit(200))
      const now = Date.now()
      const list = (r.data || []).map(function (c) {
        return Object.assign({}, c, { expired: !!(c.expireTime && c.expireTime > 0 && c.expireTime <= now) })
      })
      return { code: 0, data: { list: list, total: list.length } }
    }
    if (action === 'opsRedeemAdd') {
      const codeVal = str(event.code, 100)
      const reward = str(event.reward, 300)
      const source = str(event.source, 100)
      const expire = num(event.expireTime)
      if (!codeVal) return { code: 400, msg: '兑换码不能为空' }
      if (!reward) return { code: 400, msg: '奖励内容不能为空' }
      if (expire && expire < Date.now()) return { code: 400, msg: '过期时间不能早于当前时间' }
      const addRes = await addWithEnsure('redeem_codes', {
        code: codeVal, source: source, reward: reward, expireTime: expire,
        status: 'published', createTime: db.serverDate(), createdBy: ident.username
      })
      // 复用 feedback 的订阅推送（内部 action，仅云函数间调用可达）
      let push = { skipped: true }
      try {
        const pr = await cloud.callFunction({
          name: 'feedback',
          data: { action: 'internalPushRedeem', reward: reward, code: codeVal, fromAdminApi: true }
        })
        const res = (pr && pr.result) || {}
        // feedback 返回 { code, data: stats }；剥掉信封，让后台直接读 push.success / push.total
        push = (res && res.data && typeof res.data === 'object') ? res.data : res
        if (res && res.code !== 0 && !push.error) push = { error: String(res.msg || '推送失败').slice(0, 120) }
      } catch (e) {
        push = { error: String((e && e.message) || e).slice(0, 120) }
      }
      await log('opsRedeemAdd', codeVal, '新增兑换码：' + reward)
      return { code: 0, msg: '兑换码已添加', data: { id: addRes && addRes._id, push: push } }
    }
    if (action === 'opsRedeemRemove') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少兑换码 ID' }
      await db.collection('redeem_codes').doc(id).update({
        data: { status: 'deleted', deleteTime: db.serverDate(), deletedBy: ident.username }
      })
      await log('opsRedeemRemove', id, '下架兑换码')
      return { code: 0, msg: '已下架' }
    }

    // ==================== 活动日历 ====================
    if (action === 'opsActivityList') {
      const q = event.includeDeleted
        ? db.collection('activities')
        : db.collection('activities').where({ status: 'published' })
      const r = await safeGet(q.orderBy('startTime', 'desc').limit(200))
      return { code: 0, data: { list: r.data || [], total: (r.data || []).length } }
    }
    if (action === 'opsActivityAdd') {
      const title = str(event.title, 200)
      const start = num(event.startTime)
      const end = num(event.endTime)
      const desc = str(event.desc, 1000)
      if (!title) return { code: 400, msg: '活动名称不能为空' }
      if (!start || !end) return { code: 400, msg: '开始/结束时间不能为空' }
      if (end <= start) return { code: 400, msg: '结束时间必须晚于开始时间' }
      const addRes = await addWithEnsure('activities', {
        title: title, startTime: start, endTime: end, desc: desc,
        status: 'published', notifiedBeforeStart: false,
        createTime: db.serverDate(), createdBy: ident.username
      })
      await log('opsActivityAdd', title, '新增活动')
      return { code: 0, msg: '活动已添加', data: { id: addRes && addRes._id } }
    }
    if (action === 'opsActivityUpdate') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少活动 ID' }
      const patch = {}
      if (event.title !== undefined) {
        const t = str(event.title, 200)
        if (!t) return { code: 400, msg: '活动名称不能为空' }
        patch.title = t
      }
      const start = event.startTime !== undefined ? num(event.startTime) : undefined
      const end = event.endTime !== undefined ? num(event.endTime) : undefined
      if (start) patch.startTime = start
      if (end) patch.endTime = end
      if (start && end && end <= start) return { code: 400, msg: '结束时间必须晚于开始时间' }
      if (start) patch.notifiedBeforeStart = false
      if (event.desc !== undefined) patch.desc = str(event.desc, 1000)
      patch.updateTime = db.serverDate()
      await db.collection('activities').doc(id).update({ data: patch })
      await log('opsActivityUpdate', id, '更新活动')
      return { code: 0, msg: '活动已更新' }
    }
    if (action === 'opsActivityRemove') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少活动 ID' }
      await db.collection('activities').doc(id).update({
        data: { status: 'deleted', deleteTime: db.serverDate(), deletedBy: ident.username }
      })
      await log('opsActivityRemove', id, '下架活动')
      return { code: 0, msg: '已下架' }
    }

    // ==================== 反馈工单 ====================
    if (action === 'opsFeedbackList') {
      const status = str(event.status, 20) || 'pending'
      const q = status === 'all'
        ? db.collection('feedbacks')
        : db.collection('feedbacks').where({ status: status })
      const r = await safeGet(q.orderBy('createTime', 'desc').limit(100))
      return { code: 0, data: { list: r.data || [], total: (r.data || []).length } }
    }
    if (action === 'opsFeedbackProcess') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少工单 ID' }
      const status = str(event.status, 20) || 'done'
      await db.collection('feedbacks').doc(id).update({
        data: {
          status: status, adminNote: str(event.adminNote, 500),
          processTime: db.serverDate(), processedBy: ident.username
        }
      })
      await log('opsFeedbackProcess', id, '处理工单 → ' + status)
      return { code: 0, msg: '处理完成' }
    }

    // ==================== 玩家投稿 ====================
    if (action === 'opsSubmissionList') {
      const status = str(event.status, 20) || 'pending'
      const q = status === 'all'
        ? db.collection('submissions')
        : db.collection('submissions').where({ status: status })
      const r = await safeGet(q.orderBy('createTime', 'desc').limit(100))
      return { code: 0, data: { list: r.data || [], total: (r.data || []).length } }
    }
    if (action === 'opsSubmissionProcess') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少投稿 ID' }
      const status = str(event.status, 20)
      if (['approved', 'rejected', 'pending'].indexOf(status) < 0) return { code: 400, msg: '状态不合法' }
      await db.collection('submissions').doc(id).update({
        data: {
          status: status, adminNote: str(event.adminNote, 500),
          processTime: db.serverDate(), processedBy: ident.username
        }
      })
      await log('opsSubmissionProcess', id, '审核投稿 → ' + status)
      return { code: 0, msg: '审核完成' }
    }

    // ==================== 灰度用户 ====================
    if (action === 'opsGrayList') {
      const cfg = await loadCfg()
      return {
        code: 0,
        data: {
          grayUserList: cfgList(cfg, 'grayUserList'),
          adminOpenidList: cfgList(cfg, 'adminOpenidList')
        }
      }
    }
    if (action === 'opsGrayAdd') {
      const openid = str(event.openid, 100)
      if (!openid) return { code: 400, msg: '请输入 openid' }
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(openid)) return { code: 400, msg: 'openid 格式不正确' }
      const cfg = await loadCfg()
      const list = cfgList(cfg, 'grayUserList')
      if (list.indexOf(openid) < 0) list.push(openid)
      await setCfgList(cfg, 'grayUserList', list)
      await log('opsGrayAdd', openid, '新增灰度用户')
      return { code: 0, msg: '已添加', data: { total: list.length } }
    }
    if (action === 'opsGrayRemove') {
      const openid = str(event.openid, 100)
      if (!openid) return { code: 400, msg: '缺少 openid' }
      const cfg = await loadCfg()
      const list = cfgList(cfg, 'grayUserList').filter(function (x) { return x !== openid })
      await setCfgList(cfg, 'grayUserList', list)
      await log('opsGrayRemove', openid, '移除灰度用户')
      return { code: 0, msg: '已移除', data: { total: list.length } }
    }

    // ==================== 数据同步 ====================
    if (action === 'opsSyncStatus') {
      const out = {}
      const names = ['wiki-sync', 'bwiki-sync']
      for (let i = 0; i < names.length; i++) {
        try {
          const r = await cloud.callFunction({ name: names[i], data: { action: 'status' } })
          out[names[i]] = (r && r.result) || { code: 0 }
        } catch (e) {
          out[names[i]] = { error: String((e && e.message) || e).slice(0, 120) }
        }
      }
      return { code: 0, data: out }
    }
    if (action === 'opsSyncRun') {
      const target = str(event.target, 20) || 'official'
      const name = target === 'bwiki' ? 'bwiki-sync' : 'wiki-sync'
      const data = target === 'bwiki' ? { action: 'sync' } : { action: 'officialSync' }
      try {
        const r = await cloud.callFunction({ name: name, data: data })
        await log('opsSyncRun', name, '触发数据同步')
        return { code: 0, msg: '同步已触发', data: { target: target, result: (r && r.result) || {} } }
      } catch (e) {
        await log('opsSyncRun', name, '触发失败：' + ((e && e.message) || e), 'fail')
        return { code: 500, msg: '触发失败：' + ((e && e.message) || e) }
      }
    }

    return null
  }
}
