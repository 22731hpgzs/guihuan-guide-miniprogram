/**
 * 云函数：bwiki-sync
 * 功能：从 BWiki 归环站（wiki.biligame.com/guihuan）拉取图鉴聚合页 → 解析卡片模板 → 写入云数据库
 * 归环攻略组小程序
 *
 * 实测 BWiki 结构：归环站没有独立角色页，数据集中在聚合页，形如：
 *   颂灵者图鉴(pageid=145): {{颂灵者卡片|帕塔|属性=岩|稀有度=5|使灵=金羊毛}}
 *   使灵图鉴(pageid=203):   {{使灵卡片|初|属性=光|颂灵者=归还者}}
 *
 * 核心流程（版本号对比，页面没更新就整体跳过，零请求成本）：
 *   1. 查聚合页最新 revid，与 bwiki_sync_state 中上次同步的 revid 对比
 *   2. 一致 → 直接返回 skipped；不一致 → 拉 wikitext
 *   3. 解析全部 {{颂灵者卡片|…}} 模板调用 → name/element/rarity/spiritName
 *   4. 按字符名 upsert 到 characters 集合（source='bwiki'，与手动录入共存）
 *      —— 只更新解析出的字段，cover/desc 等已有字段自动保留
 *   5. 记录 bwiki_sync_logs；小程序端 login.getCharacters → util.mergeCharData 用本地 MOCK 补缺省字段
 *
 * 注意：BWiki 有频控，所有请求带浏览器 UA + Referer，间隔 200ms
 *
 * 调用方式（管理员或首次部署传 force:true）：
 *   action: 'sync'      同步（type: 'songlinger'默认 | 'spirit'）
 *          'status'     最近 5 条同步记录
 *          'inspect'    只解析不入库（预览效果）
 */
const cloud = require('wx-server-sdk')
const https = require('https')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const WIKI_API = 'https://wiki.biligame.com/guihuan/api.php'
const SITE_URL = 'https://wiki.biligame.com/guihuan/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) guihuan-guide-sync/1.0'
const REQUEST_DELAY = 250

// 同步目标配置：type → { 页面标题, 模板名, 目标集合, 字段映射 }
const TARGETS = {
  songlinger: { title: '颂灵者图鉴', template: '颂灵者卡片', collection: 'characters', spiritField: '使灵' },
  spirit:     { title: '使灵图鉴',   template: '使灵卡片',   collection: 'spirits',   spiritField: '颂灵者' }
}
const ELEMENT_EN = { 光: 'Light', 暗: 'Dark', 岩: 'Geo', 冰: 'Cryo', 水: 'Hydro', 火: 'Pyro', 雷: 'Electro', 风: 'Anemo', 草: 'Dendro', 虚: 'Void' }
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  try {
    if (event.action === 'status') {
      const res = await db.collection('bwiki_sync_logs').orderBy('time', 'desc').limit(5).get().catch(() => ({ data: [] }))
      return { code: 0, data: res.data }
    }

    if (event.action === 'sync' || event.action === 'inspect') {
      // 管理员校验；config 集合未配置 adminOpenidList 时放行（首次部署调试用）
      const adminOk = await isAdmin(OPENID)
      if (adminOk === false && event.force !== true) {
        return { code: 403, msg: '无权限：请将 openid 加入 config.adminOpenidList，或传 force:true' }
      }
      const type = TARGETS[event.type] ? event.type : 'songlinger'
      return await runSync(TARGETS[type], type, event.action === 'inspect')
    }

    return { code: 400, msg: '未知操作，支持 sync / inspect / status' }
  } catch (err) {
    console.error('[bwiki-sync] 错误', err)
    await writeLog({ time: Date.now(), ok: false, error: err.message })
    return { code: 500, msg: '同步失败', error: err.message }
  }
}

/* ---------------- 主流程 ---------------- */

async function runSync(target, type, inspectOnly) {
  // 1. 取聚合页 pageid + 最新 revid
  const q = await api({ action: 'query', titles: target.title, prop: 'revisions', rvprop: 'ids', format: 'json', redirects: 1 })
  const pages = ((q || {}).query || {}).pages || {}
  let pageId = null, revid = null
  Object.keys(pages).forEach(k => {
    const revs = pages[k].revisions || []
    if (revs[0]) { pageId = pages[k].pageid; revid = revs[0].revid }
  })
  if (!pageId) return { code: 404, msg: `BWiki 上找不到页面「${target.title}」` }

  // 2. 版本号对比：页面没更新 → 整体跳过
  const state = await db.collection('bwiki_sync_state').doc(`bwiki_${type}`).get().catch(() => null)
  const lastRevid = state && state.data ? state.data.revid : null
  if (!inspectOnly && revid === lastRevid) {
    return { code: 0, data: { type, pageId, revid, skipped: true, msg: 'BWiki 页面无更新，已跳过' } }
  }

  // 3. 拉 wikitext
  await sleep(REQUEST_DELAY)
  const parsed = await api({ action: 'parse', pageid: pageId, prop: 'wikitext', format: 'json' })
  const wikitext = (((parsed || {}).parse || {}).wikitext || {})['*'] || ''
  const cards = parseCards(wikitext, target.template)
  if (cards.length === 0) {
    return { code: 422, msg: `页面「${target.title}」中没有找到 {{${target.template}}} 模板，BWiki 结构可能已变更` }
  }

  // 4. inspect 预览模式：只返回解析结果
  if (inspectOnly) {
    return { code: 0, data: { type, pageId, revid, changed: revid !== lastRevid, count: cards.length, cards } }
  }

  // 5. 逐条 upsert（按 name 匹配，只写解析出的字段，已有 cover/desc 等保留）
  const stats = { type, pageId, revid, total: cards.length, created: 0, updated: 0, failed: 0, details: [] }
  for (const card of cards) {
    try {
      const old = await db.collection(target.collection).where({ name: card.name }).limit(1).get().catch(() => ({ data: [] }))
      if (old.data && old.data.length > 0) {
        await db.collection(target.collection).doc(old.data[0]._id).update({ data: card })
        stats.updated++
      } else {
        await db.collection(target.collection).add({ data: card })
        stats.created++
      }
      stats.details.push(`✓ ${card.name}`)
    } catch (e) {
      stats.failed++
      stats.details.push(`✗ ${card.name}: ${e.message}`)
    }
  }

  // 6. 记录同步状态与日志
  await db.collection('bwiki_sync_state').doc(`bwiki_${type}`)
    .set({ data: { pageId, revid, title: target.title, syncedAt: db.serverDate(), count: cards.length } })
    .catch(() => {})
  await writeLog({ time: Date.now(), ok: stats.failed === 0, ...stats })

  return { code: 0, data: stats }
}

/* ---------------- 卡片模板解析 ----------------
 * 输入 wikitext 形如：{{颂灵者卡片|帕塔|属性=岩|稀有度=5|使灵=金羊毛}}
 * 输出：[{ name:'帕塔', element:'岩', rarity:5, spiritName:'金羊毛', source:'bwiki', ... }]
 */
function parseCards(wikitext, templateName) {
  const results = []
  // 按深度配对扫描所有 {{模板名|...}} 调用（跳过嵌套内部模板）
  let i = 0
  while (i < wikitext.length - 1) {
    if (wikitext[i] === '{' && wikitext[i + 1] === '{') {
      let depth = 0, j = i
      while (j < wikitext.length - 1) {
        if (wikitext[j] === '{' && wikitext[j + 1] === '{') { depth++; j += 2 }
        else if (wikitext[j] === '}' && wikitext[j + 1] === '}') { depth--; j += 2; if (depth === 0) break }
        else j++
      }
      const inner = wikitext.slice(i + 2, j - 2)
      if (inner.startsWith(templateName)) {
        const card = parseOneCard(inner)
        if (card) results.push(card)
      }
      i = j
    } else i++
  }
  return results
}

function parseOneCard(inner) {
  // 去掉模板名后按第一层 | 分割
  const body = inner.slice(inner.indexOf('|') + 1)
  if (body === inner) return null  // 无参数调用
  const args = splitTopLevel(body)

  const card = { source: 'bwiki', status: 'published', syncedAt: db.serverDate() }
  let positional = []

  args.forEach(a => {
    const eq = a.indexOf('=')
    if (eq > 0) {
      const key = a.slice(0, eq).trim()
      const val = clean(a.slice(eq + 1))
      if (key === '属性') card.element = val
      else if (key === '稀有度' || key === '星级') card.rarity = normRarity(val)
      else if (key === '使灵' || key === '颂灵者') card.spiritName = val
      else if (key === '英文名') card.nameEn = val
      else if (key === '阵营' || key === '所属') card.faction = val
      else if (key === '定位') card.position = val
    } else {
      const v = clean(a)
      if (v) positional.push(v)
    }
  })

  const name = (positional[0] || '').trim()
  if (!name) return null
  card.name = name
  card._id = 'bwiki_' + name
  if (card.element && ELEMENT_EN[card.element]) card.elementEn = ELEMENT_EN[card.element]
  if (card.rarity === undefined) card.rarity = 5
  return card
}

function splitTopLevel(body) {
  const parts = []
  let depthT = 0, depthL = 0, buf = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i], n = body[i + 1]
    if (c === '{' && n === '{') { depthT++; buf += '{{'; i++ }
    else if (c === '}' && n === '}') { depthT--; buf += '}}'; i++ }
    else if (c === '[' && n === '[') { depthL++; buf += '[['; i++ }
    else if (c === ']' && n === ']') { depthL--; buf += ']]'; i++ }
    else if (c === '|' && depthT === 0 && depthL === 0) { parts.push(buf); buf = '' }
    else buf += c
  }
  if (buf) parts.push(buf)
  return parts
}

function clean(s) {
  return String(s || '').replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/'''?/g, '')
    .trim()
}

function normRarity(s) {
  const d = String(s).match(/[1-6]/)
  if (d) return Number(d[0])
  const c = String(s).match(/[一二三四五六]/)
  return c ? CN_NUM[c[0]] : 5
}

/* ---------------- HTTP 工具（零依赖，带频控友好头） ---------------- */

function api(params) {
  const qs = Object.keys(params).map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&')
  return new Promise((resolve, reject) => {
    https.get(`${WIKI_API}?${qs}`, { headers: { 'User-Agent': UA, 'Referer': SITE_URL } }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`BWiki HTTP ${res.statusCode}`)) }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', d => { raw += d })
      res.on('end', () => {
        try { resolve(JSON.parse(raw)) }
        catch (e) { reject(new Error('BWiki 返回非 JSON（可能触发频控拦截，稍后重试）')) }
      })
    }).on('error', reject)
  })
}

function writeLog(data) {
  return db.collection('bwiki_sync_logs').add({ data }).catch(e => {
    console.warn('[bwiki-sync] 写日志失败（集合可能未创建，请到云开发控制台创建 bwiki_sync_logs）', e.message)
  })
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

async function isAdmin(openid) {
  try {
    const res = await db.collection('config').limit(1).get()
    if (res.data.length > 0) {
      return (res.data[0].adminOpenidList || []).includes(openid)
    }
    return null  // config 未配置 → 放行，便于首次部署调试
  } catch (e) { return null }
}
