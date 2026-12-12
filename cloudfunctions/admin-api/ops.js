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

    // ==================== 互动地图（区域 / 资源类型 / 点位） ====================
    // 字段沿用原地图契约（2026-12-12 起新地图改用 pkg-data 本地数据包，后台暂未接入渲染）：
    //   1. 小程序要 regions / layers / markers 三路都有数据才用云端，否则整体降级到示意数据；
    //   2. 侧边栏用 layer._id 与 marker.layerId 匹配，因此写入时令图层 _id === layerId；
    //   3. login.getMapRegions / collect-map.getMarkers 只取 status:'published'，
    //      且按 version 过滤（小程序传 CONFIG.GAME_VERSION，默认「预约阶段」）。
    // 所有写操作都由本模块在 token 鉴权后执行，并写按人审计日志。
    const MAP_REGION_COLL = 'map_regions'
    const MAP_LAYER_COLL = 'map_layers'
    const MAP_MARKER_COLL = 'map_markers'
    const MAP_VERSION = '预约阶段'
    const MAP_ID_RE = /^[A-Za-z0-9_-]{1,40}$/
    const MAP_STATUSES = ['published', 'draft', 'deprecated']

    function validMapId(v) { return MAP_ID_RE.test(str(v, 40)) }
    function mapStatus(v) {
      const s = str(v, 20)
      return MAP_STATUSES.indexOf(s) >= 0 ? s : 'published'
    }
    function mapColor(v) {
      const c = str(v, 20)
      return /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#7BD3FF'
    }

    // doc(id).set 是 upsert：既能指定 _id（图层匹配需要），又能兜住「集合不存在」
    async function mapUpsert(coll, id, data) {
      const payload = Object.assign({}, data, { updateTime: db.serverDate() })
      try {
        return await db.collection(coll).doc(id).set({ data: payload })
      } catch (e) {
        if (!/not exist|not found|DATABASE_COLLECTION_NOT_EXIST/i.test(String(e && e.message))) throw e
        await db.createCollection(coll).catch(function () {})
        return await db.collection(coll).doc(id).set({ data: payload })
      }
    }
    async function mapAdd(coll, data) {
      return await addWithEnsure(coll, Object.assign({}, data, {
        createTime: db.serverDate(), updateTime: db.serverDate()
      }))
    }
    async function mapCount(query) {
      try { const c = await query.count(); return Number((c && c.total) || 0) } catch (e) { return 0 }
    }
    // 保证至少有一个 published 区域：否则小程序三路缺一路，会一直显示示意数据
    async function mapEnsureRegion(regionId) {
      const rid = str(regionId, 40) || 'main'
      const r = await safeGet(db.collection(MAP_REGION_COLL).where({ regionId: rid }).limit(1))
      const found = (r.data || [])[0]
      if (found) return found
      await mapUpsert(MAP_REGION_COLL, rid, {
        regionId: rid, name: '互动地图', version: MAP_VERSION, status: 'published',
        worldSize: 512, sourceWorldSize: 0, image: '', sort: 0
      })
      return { _id: rid, regionId: rid, version: MAP_VERSION, sourceWorldSize: 0 }
    }
    function mapCoordMax(region) {
      const src = region && num(region.sourceWorldSize) > 0 ? num(region.sourceWorldSize) : 512
      return src
    }

    // ==================== 互动地图开关（独立隔离配置） ====================
    // 隔离约定（不要破坏，否则会影响线上正式版）：
    //   1. 只写独立集合 map_config / 文档 switch，绝不碰 config（口令、token、订阅模板）
    //      也不碰 map_regions / map_layers / map_markers 点位数据；
    //   2. 只新增 action，不修改任何现有 action 的一行逻辑；
    //   3. 默认放行：文档不存在 / 集合不存在 / 读取失败 → enabled=true，
    //      只有显式 enabled===false 才算关闭，绝不因配置故障把地图误关；
    //   4. 本开关对「已发布的旧版小程序」不生效（旧包不读它），
    //      需带 utils/map-gate.js 的新版本小程序发版后才会按开关显示维护页。
    const MAP_SWITCH_COLL = 'map_config'
    const MAP_SWITCH_ID = 'switch'
    const MAP_SWITCH_NOTICE = '互动地图正在维护中，请稍后再来~'

    function mapSwitchDefault() {
      return { enabled: true, notice: MAP_SWITCH_NOTICE, exists: false, updatedAt: null, updatedBy: '' }
    }
    async function mapSwitchUpsert(data) {
      const payload = Object.assign({}, data, { updateTime: db.serverDate() })
      try {
        return await db.collection(MAP_SWITCH_COLL).doc(MAP_SWITCH_ID).set({ data: payload })
      } catch (e) {
        if (!/not exist|not found|DATABASE_COLLECTION_NOT_EXIST|collection not exists/i.test(String(e && e.message))) throw e
        await db.createCollection(MAP_SWITCH_COLL).catch(function () {})
        return await db.collection(MAP_SWITCH_COLL).doc(MAP_SWITCH_ID).set({ data: payload })
      }
    }

    // 后台读取当前开关（带 token 鉴权；失败一律按「开启」返回，不让后台误判为维护中）
    if (action === 'opsMapSwitchGet') {
      try {
        const r = await db.collection(MAP_SWITCH_COLL).doc(MAP_SWITCH_ID).get()
        const d = (r && r.data) || {}
        return {
          code: 0,
          data: {
            enabled: d.enabled !== false,
            notice: str(d.notice, 120) || MAP_SWITCH_NOTICE,
            exists: true,
            updatedAt: d.updatedAt || null,
            updatedBy: str(d.updatedBy, 40)
          }
        }
      } catch (e) {
        return { code: 0, data: mapSwitchDefault() }
      }
    }

    // 后台开启 / 关闭（写操作，按人审计）
    if (action === 'opsMapSwitchSet') {
      const enabled = event.enabled !== false
      const notice = str(event.notice, 120) || MAP_SWITCH_NOTICE
      await mapSwitchUpsert({
        enabled: enabled, notice: notice,
        updatedAt: db.serverDate(), updatedBy: ident.username
      })
      await log('opsMapSwitchSet', MAP_SWITCH_ID,
        (enabled ? '开启' : '关闭') + '互动地图；维护文案：' + notice)
      return {
        code: 0,
        msg: enabled ? '互动地图已开启' : '互动地图已关闭（新版小程序将显示维护中）',
        data: { enabled: enabled, notice: notice, exists: true, updatedBy: ident.username }
      }
    }

    // ---------- 列表：一次性取回三路数据 + 统计 ----------
    if (action === 'opsMapData') {
      const [rg, ly, mk] = await Promise.all([
        safeGet(db.collection(MAP_REGION_COLL).limit(100)),
        safeGet(db.collection(MAP_LAYER_COLL).limit(200)),
        safeGet(db.collection(MAP_MARKER_COLL).limit(500))
      ])
      const regions = (rg.data || []).filter(function (r) { return r.status !== 'archived' })
        .sort(function (a, b) { return num(a.sort) - num(b.sort) })
      const layers = (ly.data || []).slice()
        .sort(function (a, b) { return num(a.sort) - num(b.sort) })
      const markers = (mk.data || []).slice()
        .sort(function (a, b) { return String(a.title || '').localeCompare(String(b.title || '')) })
      const published = markers.filter(function (m) { return m.status === 'published' }).length
      return {
        code: 0,
        data: {
          regions: regions, layers: layers, markers: markers,
          counts: { regions: regions.length, layers: layers.length, markers: markers.length, published: published },
          needsBootstrap: regions.length === 0 || layers.length === 0,
          defaultVersion: MAP_VERSION
        }
      }
    }

    // ---------- 一键初始化：默认区域 + 4 个示例资源类型 ----------
    if (action === 'opsMapBootstrap') {
      await mapEnsureRegion('main')
      const samples = [
        { layerId: 'l_resource', name: '采集物', icon: '✦', iconImage: '/images/map/icon-resource.png', color: '#5AE6FF', defaultVisible: true, sort: 1 },
        { layerId: 'l_chest', name: '宝箱', icon: '▣', iconImage: '/images/map/icon-chest.png', color: '#E6D088', defaultVisible: true, sort: 2 },
        { layerId: 'l_boss', name: '强敌', icon: '⚔', iconImage: '/images/map/icon-boss.png', color: '#FF6B6B', defaultVisible: true, sort: 3 },
        { layerId: 'l_npc', name: 'NPC', icon: '◉', iconImage: '/images/map/icon-npc.png', color: '#A78BFA', defaultVisible: false, sort: 4 }
      ]
      let created = 0
      for (const s of samples) {
        const exist = await safeGet(db.collection(MAP_LAYER_COLL).where({ layerId: s.layerId }).limit(1))
        if ((exist.data || []).length) continue
        await mapUpsert(MAP_LAYER_COLL, s.layerId, s)
        created++
      }
      await log('opsMapBootstrap', 'map', '初始化互动地图基础区域与资源类型，新增 ' + created + ' 个类型')
      return { code: 0, msg: '已初始化基础区域与示例资源类型', data: { created: created } }
    }

    // ---------- 区域 ----------
    if (action === 'opsMapRegionSave') {
      const regionId = str(event.regionId, 40)
      const name = str(event.name, 60)
      if (!validMapId(regionId)) return { code: 400, msg: '区域标识只允许字母/数字/下划线/连字符（1-40 位）' }
      if (!name) return { code: 400, msg: '请填写区域名称' }
      const exist = await safeGet(db.collection(MAP_REGION_COLL).where({ regionId: regionId }).limit(1))
      const isNew = !(exist.data || []).length
      await mapUpsert(MAP_REGION_COLL, regionId, {
        regionId: regionId, name: name,
        version: str(event.version, 40) || MAP_VERSION,
        status: mapStatus(event.status),
        worldSize: num(event.worldSize) || 512,
        sourceWorldSize: Math.max(0, num(event.sourceWorldSize)),
        image: str(event.image, 400),
        sort: num(event.sort)
      })
      await log('opsMapRegionSave', regionId, (isNew ? '新增' : '编辑') + '地图区域：' + name)
      return { code: 0, msg: isNew ? '区域已添加' : '区域已更新', data: { regionId: regionId, isNew: isNew } }
    }
    if (action === 'opsMapRegionRemove') {
      const regionId = str(event.regionId, 40)
      if (!validMapId(regionId)) return { code: 400, msg: '缺少区域标识' }
      const used = await mapCount(db.collection(MAP_MARKER_COLL).where({ regionId: regionId }))
      // 软删：getMapRegions 只取 published，archived 后小程序自动不再加载
      await db.collection(MAP_REGION_COLL).doc(regionId).update({ data: { status: 'archived', updateTime: db.serverDate() } }).catch(function () {})
      await log('opsMapRegionRemove', regionId, '归档地图区域，关联点位 ' + used + ' 个')
      return { code: 0, msg: '区域已归档', data: { usedCount: used } }
    }

    // ---------- 资源类型（图层）：可自主增删改 ----------
    if (action === 'opsMapLayerSave') {
      const layerId = str(event.layerId, 40)
      const name = str(event.name, 40)
      if (!validMapId(layerId)) return { code: 400, msg: '资源类型标识只允许字母/数字/下划线/连字符（1-40 位）' }
      if (!name) return { code: 400, msg: '请填写资源类型名称' }
      const exist = await safeGet(db.collection(MAP_LAYER_COLL).where({ layerId: layerId }).limit(1))
      const isNew = !(exist.data || []).length
      await mapUpsert(MAP_LAYER_COLL, layerId, {
        layerId: layerId, name: name,
        icon: str(event.icon, 8) || '✦',
        // 真实图片图标：cloud:// fileID / https:// / 包内 /images/ 路径。
        // 留空时小程序端会自动落到内置图标，字符只作为加载失败兜底。
        iconImage: str(event.iconImage, 500),
        color: mapColor(event.color),
        defaultVisible: event.defaultVisible !== false,
        sort: num(event.sort)
      })
      await log('opsMapLayerSave', layerId, (isNew ? '新增' : '编辑') + '资源类型：' + name)
      return { code: 0, msg: isNew ? '资源类型已添加' : '资源类型已更新', data: { layerId: layerId, isNew: isNew } }
    }
    if (action === 'opsMapLayerRemove') {
      const layerId = str(event.layerId, 40)
      if (!validMapId(layerId)) return { code: 400, msg: '缺少资源类型标识' }
      const usedCount = await mapCount(db.collection(MAP_MARKER_COLL).where({ layerId: layerId, status: 'published' }))
      await db.collection(MAP_LAYER_COLL).doc(layerId).remove().catch(function () {})
      await log('opsMapLayerRemove', layerId, '删除资源类型，关联已发布点位 ' + usedCount + ' 个')
      return { code: 0, msg: '资源类型已删除', data: { usedCount: usedCount } }
    }

    // ---------- 点位：数量完全由后台增删改决定 ----------
    if (action === 'opsMapMarkerSave') {
      const regionId = str(event.regionId, 40) || 'main'
      const layerId = str(event.layerId, 40)
      const title = str(event.title, 60)
      const id = str(event.id, 60)
      if (!validMapId(layerId)) return { code: 400, msg: '请选择有效的资源类型' }
      if (!title) return { code: 400, msg: '请填写点位名称' }
      const layerRes = await safeGet(db.collection(MAP_LAYER_COLL).where({ layerId: layerId }).limit(1))
      if (!(layerRes.data || []).length) return { code: 400, msg: '资源类型不存在，请先添加' }
      const region = await mapEnsureRegion(regionId)
      const max = mapCoordMax(region)
      const x = Math.max(0, Math.min(max, num(event.x)))
      const y = Math.max(0, Math.min(max, num(event.y)))
      const payload = {
        regionId: regionId, layerId: layerId, x: x, y: y,
        title: title, desc: str(event.desc, 500),
        // 单个点位可覆盖所属资源类型的图标，留空则由小程序按类型解析
        iconImage: str(event.iconImage, 500),
        isSpoiler: !!event.isSpoiler,
        status: mapStatus(event.status),
        version: str(event.version, 40) || MAP_VERSION,
        contributor: ident.username
      }
      let savedId = id
      if (id) {
        try {
          await db.collection(MAP_MARKER_COLL).doc(id).update({ data: Object.assign({}, payload, { updateTime: db.serverDate() }) })
        } catch (e) {
          if (/not exist|not found/i.test(String(e && e.message))) return { code: 404, msg: '点位不存在或已被删除' }
          throw e
        }
      } else {
        const r = await mapAdd(MAP_MARKER_COLL, payload)
        savedId = (r && r._id) || ''
      }
      await log('opsMapMarkerSave', savedId || title, (id ? '编辑' : '新增') + '点位：' + title)
      return { code: 0, msg: id ? '点位已更新' : '点位已添加', data: { id: savedId } }
    }
    if (action === 'opsMapMarkerRemove') {
      const id = str(event.id, 60)
      if (!id) return { code: 400, msg: '缺少点位 ID' }
      // 软删：getMarkers 只取 published；与 init.md「deprecated 标记，不物理删除」一致
      try {
        await db.collection(MAP_MARKER_COLL).doc(id).update({ data: { status: 'deprecated', updateTime: db.serverDate() } })
      } catch (e) {
        if (/not exist|not found/i.test(String(e && e.message))) return { code: 404, msg: '点位不存在' }
        throw e
      }
      await log('opsMapMarkerRemove', id, '下架点位')
      return { code: 0, msg: '点位已下架' }
    }
    // 批量新增：一次生成 N 个待编辑点位，坐标按网格自动铺开，方便快速调整点位数量
    if (action === 'opsMapMarkerBatch') {
      const count = Math.max(1, Math.min(50, Math.floor(num(event.count)) || 1))
      const regionId = str(event.regionId, 40) || 'main'
      const layerId = str(event.layerId, 40)
      if (!validMapId(layerId)) return { code: 400, msg: '请选择有效的资源类型' }
      const layerRes = await safeGet(db.collection(MAP_LAYER_COLL).where({ layerId: layerId }).limit(1))
      if (!(layerRes.data || []).length) return { code: 400, msg: '资源类型不存在，请先添加' }
      const region = await mapEnsureRegion(regionId)
      const max = mapCoordMax(region)
      const version = str(event.version, 40) || MAP_VERSION
      const iconImage = str(event.iconImage, 500)
      const cols = Math.ceil(Math.sqrt(count))
      const rows = Math.ceil(count / cols)
      let added = 0
      for (let i = 0; i < count; i++) {
        const gx = ((i % cols) + 1) / (cols + 1)
        const gy = (Math.floor(i / cols) + 1) / (rows + 1)
        const doc = {
          regionId: regionId, layerId: layerId,
          x: Math.round(gx * max), y: Math.round(gy * max),
          title: '新点位 ' + (i + 1), desc: '',
          isSpoiler: false, status: 'published', version: version,
          contributor: ident.username
        }
        // 批量创建也支持自定义图标：留空则不写字段，小程序自动回退到类型图标/内置图标
        if (iconImage) doc.iconImage = iconImage
        await mapAdd(MAP_MARKER_COLL, doc)
        added++
      }
      await log('opsMapMarkerBatch', layerId, '批量新增 ' + added + ' 个点位')
      return { code: 0, msg: '已批量新增 ' + added + ' 个点位', data: { added: added } }
    }

    return null
  }
}
