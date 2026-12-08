/**
 * 云函数：wiki-sync
 * 功能：
 *   1. BWiki 模块（原有）：从 BWiki（wiki.biligame.com/guihuan，MediaWiki 架构）抓取
 *      角色图鉴 / 使灵图鉴 / 首页资讯板块，解析后同步至云开发数据库。
 *   2. 官方源模块（新增）：
 *      - 主源A：QQ 频道公开页（pd.qq.com/g/pd86709675，服务端渲染，无需登录），
 *        按「环宝①号 / 频道主」过滤官方帖
 *      - 主源B：微博 @归环官方 聚合页（sina.cn/media/7947701804，服务端渲染，无需登录）
 *      - 抓取后自动分类分流：含兑换码 → redeem_codes；含活动起止时间 → activities；
 *        其余官方动态 → news
 *      - 定时触发器每 30 分钟自动同步官方源（config.json: officialSyncTimer）
 *      - officialIngest：预留 QQ 频道机器人实时推送入口（申请到机器人后零改动接入）
 *
 * 用法（开发者工具云函数面板右键「云端安装依赖并上传」后调用）：
 *   action 取值：
 *     - preview          只抓取解析并返回结果，不写数据库（首次接入务必先用这个校验）
 *     - sync             抓取解析并同步入库
 *                        · BWiki 模块按 name/title 匹配已有文档 → 只更新白名单字段；
 *                          未匹配的新条目默认【跳过】，传入 allowInsert: true 才会新增
 *                        · 官方源模块：新兑换码 / 新活动自动入库（幂等，按唯一键去重）
 *     - officialSync     只跑官方源同步（QQ 频道 + 微博 → 三路分流入库）
 *     - officialPreview  只跑官方源抓取解析预览（不写库）
 *     - officialIngest   QQ 频道机器人实时推送入口（预留，见下方「终极方案接入说明」）
 *     - status           查看各集合文档数与最近一次同步日志
 *
 * 参数示例：
 *   { action: 'sync', allowInsert: true, modules: ['characters', 'spirits', 'news', 'official'] }
 *
 * 数据来源与协议：
 *   - BWiki 内容采用 CC BY-NC-SA 4.0 协议，本小程序为非盈利粉丝项目（NC 兼容），
 *     同步写入的文档均带 source / wikiUrl 字段用于署名溯源。
 *   - QQ 频道公开分享页与新浪移动端聚合页均为公开网页，仅抓取官方账号公开发布的内容，
 *     保留 30 分钟的低频轮询与署名，尊重来源平台。
 *
 * 防错设计：
 *   1. HTTP 使用 Node 内置 https，零额外依赖，单页 10s 超时
 *   2. 各模块相互独立 try/catch，单源失败不影响其他模块
 *   3. BWiki 模块默认 allowInsert=false：只更新既有数据，绝不产生重复条目
 *   4. 官方源按唯一键（feedId / 帖子id / 兑换码字符串 / 活动标题）幂等去重，
 *      管理员软删除（status != published）的条目不会被自动同步复活
 *   5. 每次同步写入 wiki_sync_log 留痕，status 可随时回查
 *
 * ==================== 终极方案：QQ 频道机器人接入说明（预留） ====================
 * 官方频道若同意拉入机器人（q.qq.com 申请），机器人收到官方发帖事件后，
 * 将事件转发为本云函数的 officialIngest 调用即可实时入库（无需等 30 分钟轮询）：
 *
 *   cloud.callFunction({ name: 'wiki-sync', data: {
 *     action: 'officialIngest',
 *     secret: '<与 config 集合 ingestSecret 字段一致的密钥>',
 *     items: [{ title: '帖子标题', content: '帖子正文', time: 1786096820000 }]
 *   }})
 *
 * 未在 config 集合配置 ingestSecret 时该入口默认关闭（拒绝所有请求）。
 * 轮询（officialSyncTimer）与机器人推送可并存：同一条内容按唯一键去重，不会重复。
 */
const cloud = require('wx-server-sdk')
const https = require('https')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const WIKI_API = 'https://wiki.biligame.com/guihuan/api.php'
const WIKI_HOME = 'https://wiki.biligame.com/guihuan/'
// 首页 "近期活动" 与 "公告" 区块在 PC/手机端各渲染一份，解析后需按标题去重
const DEFAULT_COVER = '/images/logo/logo.png'

// ==================== 官方源配置 ====================
// 主源A：归环官方 QQ 频道公开分享页（服务端渲染，无需登录）
const QQ_CHANNEL_URL = 'https://pd.qq.com/g/pd86709675'
// 官方账号判定：昵称前缀（环宝①号 / 环宝②号…）或频道主标签
const OFFICIAL_NICK_PREFIXES = ['环宝']
const OFFICIAL_TAG_NAME = '频道主'
// 主源B：微博 @归环官方 新浪移动端聚合页（服务端渲染，无需登录）
const WEIBO_MEDIA_URL = 'https://sina.cn/media/7947701804'

// ============ HTTP 抓取（内置 https，10s 超时） ============
function fetchWikitext(pageTitle) {
  return new Promise((resolve, reject) => {
    const url = WIKI_API +
      '?action=parse&format=json&prop=wikitext&page=' + encodeURIComponent(pageTitle)
    const req = https.get(url, {
      timeout: 10000,
      headers: {
        'User-Agent': 'GuihuanGuideMiniProgram/1.0 (fan-made, non-commercial; sync tool)',
        'Accept': 'application/json'
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error('HTTP ' + res.statusCode + ' @ ' + pageTitle))
      }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => {
        try {
          const json = JSON.parse(raw)
          if (json.error) {
            return reject(new Error('BWiki API 错误: ' + (json.error.info || json.error.code)))
          }
          const text = json.parse && json.parse.wikitext && json.parse.wikitext['*']
          if (typeof text !== 'string' || !text) {
            return reject(new Error('页面无 wikitext 内容: ' + pageTitle))
          }
          resolve(text)
        } catch (e) {
          reject(new Error('响应解析失败: ' + e.message))
        }
      })
    })
    req.on('timeout', () => { req.destroy(new Error('请求超时(10s): ' + pageTitle)) })
    req.on('error', (e) => reject(e))
  })
}

// 通用网页抓取（官方源用）：返回原始 HTML 文本
function httpGetText(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      // 官方源抓取超时收紧到 2.5s：云端默认 3s 超时下给批量入库留出时间预算
      timeout: 2500,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 GuihuanGuideMiniProgram/1.0 (fan-made, non-commercial; sync tool)',
        'Accept': 'text/html,application/xhtml+xml'
      }
    }, (res) => {
      // 30x 跟随一层
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        return httpGetText(next).then(resolve, reject)
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error('HTTP ' + res.statusCode + ' @ ' + url))
      }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => resolve(raw))
    })
    req.on('timeout', () => { req.destroy(new Error('请求超时(10s): ' + url)) })
    req.on('error', (e) => reject(e))
  })
}

// ============ 解析器（均基于正则 + 严格字段校验，脏数据直接跳过） ============

// {{颂灵者卡片|名字|属性=光|稀有度=5|使灵=初}} → characters
function parseCharacters(wikitext) {
  const list = []
  const re = /\{\{颂灵者卡片\|([^|}]+)\|属性=([^|}]+)\|稀有度=([^|}]+)\|使灵=([^}|]+)/g
  let m
  while ((m = re.exec(wikitext)) !== null) {
    const name = m[1].trim()
    const element = m[2].trim()
    const rarity = parseInt(String(m[3]).replace(/[^0-9]/g, ''), 10)
    const spiritName = m[4].trim()
    if (!name || !element || !(rarity > 0) || !spiritName) continue // 字段残缺则跳过
    if (list.some(c => c.name === name)) continue // 去重
    list.push({ name, element, rarity, spiritName, wikiUrl: WIKI_HOME + encodeURIComponent(name) })
  }
  return list
}

// {{使灵卡片|名字|属性=光|颂灵者=归还者}} → spirits
function parseSpirits(wikitext) {
  const list = []
  const re = /\{\{使灵卡片\|([^|}]+)\|属性=([^|}]+)\|颂灵者=([^}|]+)/g
  let m
  while ((m = re.exec(wikitext)) !== null) {
    const name = m[1].trim()
    const element = m[2].trim()
    const character = m[3].trim()
    if (!name || !element || !character) continue
    if (list.some(s => s.name === name)) continue
    list.push({ name, element, character, wikiUrl: WIKI_HOME + encodeURIComponent(name) })
  }
  return list
}

// 首页 {{板块|活动|名称|时间|描述}} + {{板块|文章|分类|标题|描述}} → news（按标题去重）
function parseNews(wikitext) {
  const map = {} // title -> doc，天然去重（PC/手机镜像重复条目）
  let m
  const reAct = /\{\{板块\|活动\|([^|}]+)\|([^|}]+)\|([^}|]+)/g
  while ((m = reAct.exec(wikitext)) !== null) {
    const title = m[1].trim()
    const time = m[2].trim()
    const desc = m[3].trim()
    if (!title) continue
    map[title] = {
      title,
      tag: '活动',
      date: time || '',
      summary: (time ? '时间：' + time : '') + (desc ? (time ? ' · ' : '') + desc : ''),
      wikiUrl: WIKI_HOME + encodeURIComponent(title)
    }
  }
  const reArt = /\{\{板块\|文章\|([^|}]+)\|([^|}]+)\|([^}|]+)/g
  while ((m = reArt.exec(wikitext)) !== null) {
    const category = m[1].trim()
    const title = m[2].trim()
    const desc = m[3].trim()
    if (!title) continue
    if (!map[title]) {
      map[title] = {
        title,
        tag: category || '公告',
        date: '',
        summary: desc || '',
        wikiUrl: WIKI_HOME + encodeURIComponent(title)
      }
    }
  }
  return Object.keys(map).map(k => map[k])
}

/**
 * bwiki 日期串 → 发布时间戳（北京时间当天 0 点）
 * 支持 '2026-04-02'、'2026.03.30~04.14'（取起始日）、'2026年04月02日'；
 * 无法解析（如 '2026年'、'待公布'、空串）返回 0
 */
function parseBwikiPublishTime(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return 0
  const m = /(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})/.exec(dateStr)
  if (!m) return 0
  return Date.UTC(+m[1], +m[2] - 1, +m[3], -8)
}

// ==================== 主源A：QQ 频道公开页解析 ====================

// QQ 频道分享页为 Nuxt SSR，帖子数据以「索引表」格式嵌在
// <script type="application/json" id="__NUXT_DATA__"> 中：表内对象/数组的数字值
// 均为下标引用，需递归解引用还原（2026-08-24 实测验证）
const NUXT_WRAPPERS = new Set(['ShallowReactive', 'ShallowRef', 'Ref', 'EmptyRef', 'EmptyUrl', 'Island', 'NuxtError', 'Reactive', 'ShallowReadonly', 'Readonly'])

function decodeNuxtPayload(html) {
  const idx = html.indexOf('id="__NUXT_DATA__"')
  if (idx < 0) throw new Error('QQ 频道页未包含 __NUXT_DATA__（页面结构可能已改版）')
  const s = html.indexOf('>', idx) + 1
  const e = html.indexOf('</script>', s)
  const nodes = JSON.parse(html.slice(s, e))

  function resolve(i, depth) {
    if (depth > 30) return null
    const v = nodes[i]
    if (Array.isArray(v)) {
      // ["ShallowReactive", refIndex] 等包装器 → 解内层
      if (typeof v[0] === 'string' && NUXT_WRAPPERS.has(v[0])) {
        if (v[0] === 'NuxtError' || v[0] === 'Island') return v
        return resolve(v[1], depth + 1)
      }
      return v.map(el => (typeof el === 'number' ? resolve(el, depth + 1) : el))
    }
    if (v && typeof v === 'object') {
      const out = {}
      for (const k of Object.keys(v)) {
        out[k] = typeof v[k] === 'number' ? resolve(v[k], depth + 1) : v[k]
      }
      return out
    }
    return v
  }
  return resolve(0, 0)
}

// 在解码后的 payload 中查找 vecFeed（频道帖子列表）
function findVecFeed(root) {
  let found = null
  ;(function walk(o, d) {
    if (!o || typeof o !== 'object' || d > 12 || found) return
    if (!Array.isArray(o) && 'vecFeed' in o) { found = o.vecFeed; return }
    if (Array.isArray(o)) o.forEach(v => walk(v, d + 1))
    else Object.keys(o).forEach(k => walk(o[k], d + 1))
  })(root, 0)
  return found
}

// 官方账号判定
function isOfficialQQPoster(poster) {
  if (!poster) return false
  const nick = String(poster.nick || '')
  if (OFFICIAL_NICK_PREFIXES.some(p => nick.indexOf(p) === 0)) return true
  const tag = poster.manage_tag
  if (tag && String(tag.tag_name || '') === OFFICIAL_TAG_NAME) return true
  return false
}

// vecFeed → 统一官方动态 item 列表
function extractQQItems(feeds) {
  const items = []
  for (const f of (feeds || [])) {
    try {
      if (!isOfficialQQPoster(f.poster)) continue
      const segs = ((f.contents && f.contents.contents) || [])
        .filter(c => String(c.type) === '1' && c.text_content)
        .map(c => String(c.text_content.text || ''))
      const content = segs.join('').replace(/\u200b/g, '').trim()
      if (!content) continue
      const timeMs = Number(f.createTime) * 1000
      if (!timeMs) continue
      items.push({
        sourceKey: 'qq_' + String(f.id || ''),       // feedId（B_xxx），唯一键
        sourceLabel: 'QQ频道官方',
        title: makeTitle(content),
        time: timeMs,
        content,
        url: QQ_CHANNEL_URL
      })
    } catch (e) { /* 单条解析失败跳过 */ }
  }
  return items
}

// ==================== 主源B：微博聚合页解析 ====================

// 极简 HTML 实体还原（聚合页正文只用到这几个）
function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x?[0-9a-fA-F]+;/g, ' ')
}

// <a class="post-link" href="/news/detail/<id>.html">…<div class="time">YYYY-MM-DD HH:mm…
// …<div class="post-text">正文</div> → item 列表
function parseWeiboPosts(html) {
  const items = []
  const re = /<a class="post-link" href="\/news\/detail\/(\d+)\.html"[\s\S]*?<div class="time">(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})[\s\S]*?<div class="post-text">([\s\S]*?)<\/div>/g
  let m
  while ((m = re.exec(html)) !== null) {
    const id = m[1]
    // 新浪聚合页时间为北京时间 → 按 +8 时区转毫秒
    const timeMs = Date.UTC(Number(m[2]), Number(m[3]) - 1, Number(m[4]), Number(m[5]) - 8, Number(m[6]))
    const content = decodeEntities(m[7]).replace(/\s+/g, ' ').trim()
    if (!content || !timeMs) continue
    items.push({
      sourceKey: 'wb_' + id,                        // 帖子 id，唯一键
      sourceLabel: '微博官方',
      title: makeTitle(content),
      time: timeMs,
      content,
      url: 'https://sina.cn/news/detail/' + id + '.html'
    })
  }
  return items
}

// ==================== 官方动态分类器（三路分流） ====================

// 标题提取：取第一行有效文本，去 #话题# 与装饰符
function makeTitle(text) {
  let t = String(text).split('\n').map(s => s.trim()).filter(Boolean)[0] || ''
  t = t.replace(/#[^#]{1,30}#/g, '').replace(/[∞]/g, '').trim()
  if (!t) t = String(text).replace(/\s+/g, ' ').trim().slice(0, 30)
  return t.slice(0, 40)
}

// 兑换码提取：仅识别「兑换码/礼包码/口令」等关键词紧邻的字母数字串，
// 避免把 REDLAND2026、ChinaJoy2026 这类话题词误判为兑换码
function extractRedeemCodes(text) {
  const codes = []
  const re = /(?:兑换码|礼包码|兑换口令|口令|CDK)\s*[0-9]{0,2}\s*[：:：=]*\s*([A-Za-z0-9]{6,24})/g
  let m
  while ((m = re.exec(text)) !== null) {
    const code = m[1].toUpperCase()
    const hasLetter = /[A-Z]/.test(code)
    const hasDigit = /[0-9]/.test(code)
    if (!hasLetter || !hasDigit) continue   // 纯字母/纯数字串基本不是兑换码
    if (codes.indexOf(code) < 0) codes.push(code)
  }
  // 有效期提取：「X月X日前有效/过期/截止」或「有效期至X月X日」
  return codes.map(code => ({ code, expireTime: extractCodeExpire(text) }))
}

// 兑换码有效期（毫秒，0 = 长期）
function extractCodeExpire(text) {
  let m = /(?:有效期至|截止|过期|前有效|前兑换)/.test(text) ? /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text) : null
  if (!m) m = /(\d{1,2})月(\d{1,2})日(?:24时|24:00)?前/.exec(text)
  if (m) {
    const y = m.length >= 4 ? Number(m[1]) : new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear()
    const mo = Number(m[m.length - 2])
    const d = Number(m[m.length - 1])
    if (m.length >= 4) return Date.UTC(y, mo - 1, d, 16 - 8) // 当日 24:00（北京时间）
    return Date.UTC(y, mo - 1, d, 16 - 8)
  }
  return 0
}

// 活动起止时间提取：支持「2026年7月31日——2026年8月3日」「3月30日至4月14日」，
// 返回 { startTime, endTime } 毫秒（北京时间解析）；无起止范围返回 null
function extractActivityRange(text) {
  const P = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, (h || 0) - 8, mi || 0)
  let m = /(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[点时:：](\d{1,2})分?)?\s*(?:——|—|–|-|~|～|至|到)\s*(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[点时:：](\d{1,2})分?)?/.exec(text)
  if (m) {
    return {
      startTime: P(+m[1], +m[2], +m[3], +m[4], +m[5]),
      endTime: P(+m[6], +m[7], +m[8], +m[9] || 23, m[10] || 59)
    }
  }
  m = /(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[点时:：](\d{1,2})分?)?\s*(?:——|—|–|-|~|～|至|到)\s*(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[点时:：](\d{1,2})分?)?/.exec(text)
  if (m) {
    const y = new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear() // 无年份默认当年
    return {
      startTime: P(y, +m[1], +m[2], +m[3], +m[4]),
      endTime: P(y, +m[5], +m[6], +m[7] || 23, m[8] || 59)
    }
  }
  return null
}

// 活动判定关键词（有起止时间且含活动语义词才进活动日历，避免普通日程误入）
const ACTIVITY_KEYWORDS = /活动|招募|开启|截止|报名|参展|展览|许愿|挑战|抽奖|签到|兑换|限定|发放/

// 单条官方动态 → { news, redeems, activity }
function classifyOfficialItem(item) {
  const text = item.content
  const redeems = extractRedeemCodes(text)

  let activity = null
  const range = extractActivityRange(text)
  if (range && ACTIVITY_KEYWORDS.test(text)) {
    // 已结束超过 30 天的旧活动不再入日历（微博聚合页含 100 条历史，避免日历被塞满）
    if (range.endTime > Date.now() - 30 * 24 * 3600 * 1000) {
      activity = { startTime: range.startTime, endTime: range.endTime }
    }
  }

  return {
    news: {
      title: item.title || makeTitle(text),
      tag: redeems.length ? '兑换码' : (activity ? '活动' : '公告'),
      date: bjDateStr(item.time),
      summary: text.replace(/\s+/g, ' ').slice(0, 120)
    },
    redeems,
    activity
  }
}

/** 毫秒时间戳 → 北京日期 'YYYY-MM-DD' */
function bjDateStr(ms) {
  if (!ms) return ''
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

// ==================== 官方源抓取（A + B 并行，互不影响） ====================
async function fetchOfficial() {
  const [qqHtml, wbHtml] = await Promise.all([
    httpGetText(QQ_CHANNEL_URL).catch(e => ({ __err: e.message })),
    httpGetText(WEIBO_MEDIA_URL).catch(e => ({ __err: e.message }))
  ])
  const result = { qq: { list: [], error: null }, weibo: { list: [], error: null } }

  if (qqHtml.__err) {
    result.qq.error = qqHtml.__err
  } else {
    try {
      const payload = decodeNuxtPayload(qqHtml)
      result.qq.list = extractQQItems(findVecFeed(payload))
    } catch (e) {
      result.qq.error = 'QQ频道解析失败: ' + e.message
    }
  }
  if (wbHtml.__err) {
    result.weibo.error = wbHtml.__err
  } else {
    try {
      result.weibo.list = parseWeiboPosts(wbHtml)
    } catch (e) {
      result.weibo.error = '微博聚合页解析失败: ' + e.message
    }
  }
  return result
}

// ==================== 官方源入库（幂等去重 + 新兑换码推送） ====================
// 批量模式：先一次性查出全部已存在条目，再分批并行写入。
// 避免逐条串行查询（云端默认 3 秒超时下，微博 100 条历史会跑不完）。

/** 按 field in values 分批查询已存在文档，返回 Map(field值 → 文档) */
async function fetchExistingByField(coll, field, values) {
  const found = new Map()
  if (!values.length) return found
  for (let i = 0; i < values.length; i += 50) {
    const res = await db.collection(coll)
      .where({ [field]: _.in(values.slice(i, i + 50)) })
      .limit(1000)
      .get()
    for (const doc of res.data) found.set(doc[field], doc)
  }
  return found
}

/** 分批并行执行异步任务（默认 10 并发），单条失败不影响其他 */
async function runBatch(tasks, batchSize) {
  for (let i = 0; i < tasks.length; i += (batchSize || 10)) {
    await Promise.all(tasks.slice(i, i + (batchSize || 10)).map(fn => fn()))
  }
}

async function syncOfficialModule(items) {
  const stats = {
    fetched: items.length,
    news: { inserted: 0, updated: 0, skipped: 0 },
    redeemCodes: { inserted: 0, skipped: 0 },
    activities: { inserted: 0, skipped: 0 },
    push: null,
    errors: []
  }
  const pushedCodes = []
  if (!items.length) return stats

  // ---- 预分类 + 汇总待查键（去重） ----
  const classified = items.map(item => {
    try { return { item, c: classifyOfficialItem(item) } }
    catch (e) { stats.errors.push('[' + (item.title || item.sourceKey) + '] ' + e.message); return null }
  }).filter(Boolean)
  const newsTitles = [...new Set(classified.map(x => x.c.news.title).filter(Boolean))]
  const allCodes = [...new Set([].concat(...classified.map(x => x.c.redeems.map(r => r.code))))]
  const actTitles = [...new Set(classified.filter(x => x.c.activity).map(x => x.c.news.title).filter(Boolean))]

  // ---- 三集合各自一次性批量查询已存在条目 ----
  const [newsFound, codeFound, actFound] = await Promise.all([
    fetchExistingByField('news', 'title', newsTitles),
    fetchExistingByField('redeem_codes', 'code', allCodes),
    fetchExistingByField('activities', 'title', actTitles)
  ])

  const writeTasks = []

  for (const { item, c } of classified) {
    // ---- ① news：官方动态一律进资讯流（按标题去重，跨源同题自动合并）----
    const newsDoc = newsFound.get(c.news.title)
    if (newsDoc) {
      if (newsDoc.status === 'published') {
        // 只补充溯源字段，不覆盖人工维护的封面/摘要
        writeTasks.push(async () => {
          await db.collection('news').doc(newsDoc._id).update({
            data: { officialUrl: item.url, officialSyncTime: Date.now() }
          })
          stats.news.updated++
        })
      } else {
        stats.news.skipped++ // 管理员已下架，不复活
      }
    } else {
      newsFound.set(c.news.title, true) // 同批内同题防重
      writeTasks.push(async () => {
        await db.collection('news').add({
          data: {
            _id: hashId('ofc_news', item.sourceKey),
            title: c.news.title, tag: c.news.tag,
            source: '官方动态 · ' + item.sourceLabel,
            date: c.news.date, cover: DEFAULT_COVER,
            summary: c.news.summary, target: 'copy', targetId: '',
            status: 'published', publishTime: item.time, sort: 1,
            autoSync: true, sourceKey: item.sourceKey,
            officialUrl: item.url, officialSyncTime: Date.now()
          }
        })
        stats.news.inserted++
      })
    }

    // ---- ② redeem_codes：正文中识别出的兑换码（按 code 字符串全局去重）----
    for (const r of c.redeems) {
      if (codeFound.has(r.code)) { stats.redeemCodes.skipped++; continue }
      codeFound.set(r.code, true) // 同批内重复码防重
      writeTasks.push(async () => {
        await db.collection('redeem_codes').add({
          data: {
            _id: hashId('ofc_code', item.sourceKey + '_' + r.code),
            code: r.code,
            source: item.sourceLabel,
            reward: c.news.title || '官方兑换码',
            expireTime: r.expireTime || 0,
            status: 'published',
            autoSync: true, sourceKey: item.sourceKey,
            officialUrl: item.url,
            createTime: db.serverDate()
          }
        })
        stats.redeemCodes.inserted++
        pushedCodes.push({ code: r.code, reward: c.news.title || '官方兑换码' })
      })
    }

    // ---- ③ activities：带起止时间的官方活动（按标题去重，跨源同题自动合并）----
    if (c.activity) {
      if (actFound.has(c.news.title)) { stats.activities.skipped++; continue }
      actFound.set(c.news.title, true) // 同批内同题防重
      writeTasks.push(async () => {
        await db.collection('activities').add({
          data: {
            _id: hashId('ofc_act', item.sourceKey),
            title: c.news.title,
            startTime: c.activity.startTime,
            endTime: c.activity.endTime,
            desc: c.news.summary,
            status: 'published',
            notifiedBeforeStart: false,
            autoSync: true, sourceKey: item.sourceKey,
            officialUrl: item.url,
            createTime: db.serverDate()
          }
        })
        stats.activities.inserted++
      })
    }
  }

  // 分批并行写入（20 并发：3 秒超时下首次回灌 100+ 条资讯的生死线），单条失败只记错误不中断整批
  const guarded = writeTasks.map(fn => async () => {
    try { await fn() } catch (e) { stats.errors.push(e.message) }
  })
  await runBatch(guarded, 20)

  // 新兑换码统一推送订阅消息（复用 feedback 的 redeem 模板配置，失败不影响同步结果）
  if (pushedCodes.length) {
    stats.push = { codes: pushedCodes.map(p => p.code), result: await pushOfficialRedeemNotify(pushedCodes) }
  }
  return stats
}

// 新兑换码订阅消息推送（模板 ID 在 config 集合 subscribeTemplates.redeem，未配置则跳过）
async function pushOfficialRedeemNotify(codes) {
  const stats = { total: 0, success: 0, fail: 0, reason: '' }
  try {
    const configRes = await db.collection('config').limit(1).get()
    const tmplId = ((configRes.data[0] || {}).subscribeTemplates || {}).redeem || ''
    if (!tmplId) {
      stats.reason = '未配置订阅消息模板ID（config.subscribeTemplates.redeem），跳过推送'
      return stats
    }
    const usersRes = await db.collection('subscribe_users')
      .where({ template: 'redeem', status: 'accept' })
      .limit(1000)
      .get()
    stats.total = usersRes.data.length
    for (const u of usersRes.data.slice(0, 200)) {
      try {
        await cloud.openapi.subscribeMessage.send({
          touser: u.openid,
          templateId: tmplId,
          page: 'packageA/pages/redeem/index',
          miniprogramState: 'formal',
          data: {
            thing1: { value: '新兑换码上线（官方同步）' },
            thing2: { value: cutStr(codes.map(c => c.reward).join('；'), 20) },
            time3: { value: bjTimeStr(Date.now()) }
          }
        })
        stats.success++
      } catch (e) {
        stats.fail++
        if (e.errCode === 43101) {
          try {
            await db.collection('subscribe_users').doc(u._id).update({ data: { status: 'expired', updateTime: db.serverDate() } })
          } catch (e2) { /* 忽略 */ }
        }
      }
    }
  } catch (e) {
    stats.reason = e.message
  }
  return stats
}

/** 毫秒时间戳 → 北京时间 'YYYY-MM-DD HH:mm'（订阅消息 time 字段格式） */
function bjTimeStr(ms) {
  const d = new Date(ms + 8 * 3600 * 1000)
  const p = n => String(n).padStart(2, '0')
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes())
}

/** 截断字符串（订阅消息 thing 字段有长度上限） */
function cutStr(str, max) {
  const s = String(str || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

// ============ 抓取三个页面并解析（并行，互不影响） ============
async function fetchAll() {
  const [charPage, spiritPage, homePage] = await Promise.all([
    fetchWikitext('颂灵者图鉴').catch(e => ({ __err: e.message })),
    fetchWikitext('使灵图鉴').catch(e => ({ __err: e.message })),
    fetchWikitext('首页').catch(e => ({ __err: e.message }))
  ])
  const result = {}
  result.characters = charPage.__err
    ? { error: charPage.__err, list: [] }
    : { list: parseCharacters(charPage) }
  result.spirits = spiritPage.__err
    ? { error: spiritPage.__err, list: [] }
    : { list: parseSpirits(spiritPage) }
  result.news = homePage.__err
    ? { error: homePage.__err, list: [] }
    : { list: parseNews(homePage) }
  return result
}

// ============ 稳定 _id：由标题生成确定性哈希，重复同步只更新不重复插入 ============
function hashId(prefix, text) {
  let h = 5381
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  }
  return 'bwiki_' + prefix + '_' + h.toString(36)
}

// ============ 同步入库（更新白名单字段 / 可选插入新条目） ============
async function syncModule(module, parsed, allowInsert) {
  const stats = { module, fetched: parsed.list.length, updated: 0, inserted: 0, skippedNew: 0, error: parsed.error || null }
  if (parsed.error || !parsed.list.length) return stats

  for (const item of parsed.list) {
    try {
      if (module === 'characters') {
        const found = await db.collection('characters').where({ name: item.name }).limit(1).get()
        if (found.data && found.data.length) {
          // 只更新白名单字段，绝不触碰本地维护的 cover/desc/skills 等
          await db.collection('characters').doc(found.data[0]._id).update({
            data: { rarity: item.rarity, element: item.element, spiritName: item.spiritName, wikiUrl: item.wikiUrl, bwikiSyncTime: Date.now() }
          })
          stats.updated++
        } else if (allowInsert) {
          await db.collection('characters').add({
            data: {
              _id: hashId('char', item.name),
              name: item.name, rarity: item.rarity, element: item.element, spiritName: item.spiritName,
              cover: DEFAULT_COVER, desc: '', status: 'published',
              source: 'bwiki', wikiUrl: item.wikiUrl,
              updateTime: Date.now(), bwikiSyncTime: Date.now()
            }
          })
          stats.inserted++
        } else {
          stats.skippedNew++
        }
      } else if (module === 'spirits') {
        const found = await db.collection('spirits').where({ name: item.name }).limit(1).get()
        if (found.data && found.data.length) {
          await db.collection('spirits').doc(found.data[0]._id).update({
            data: { element: item.element, character: item.character, wikiUrl: item.wikiUrl, bwikiSyncTime: Date.now() }
          })
          stats.updated++
        } else if (allowInsert) {
          await db.collection('spirits').add({
            data: {
              _id: hashId('spirit', item.name),
              name: item.name, nameEn: '', element: item.element, character: item.character,
              cover: DEFAULT_COVER, portrait: DEFAULT_COVER, desc: '',
              status: 'published', source: 'bwiki', wikiUrl: item.wikiUrl,
              bwikiSyncTime: Date.now()
            }
          })
          stats.inserted++
        } else {
          stats.skippedNew++
        }
      } else if (module === 'news') {
        const found = await db.collection('news').where({ title: item.title }).limit(1).get()
        // bwiki 资讯真实发布时间：优先从 date 串解析（如 '2026-04-02'），
        // 解析不到再退回当前时间（历史版本直接用 Date.now()，导致老公告被归到同步当月）
        const bwikiTime = parseBwikiPublishTime(item.date)
        if (found.data && found.data.length) {
          // 资讯已存在：只补充溯源字段，不覆盖人工维护的封面与摘要；
          // date 可解析出真实日期时回写 publishTime，修正早期同步留下的错误时间
          const patch = { wikiUrl: item.wikiUrl, bwikiSyncTime: Date.now() }
          if (bwikiTime) patch.publishTime = bwikiTime
          await db.collection('news').doc(found.data[0]._id).update({ data: patch })
          stats.updated++
        } else if (allowInsert) {
          await db.collection('news').add({
            data: {
              _id: hashId('news', item.title),
              title: item.title, tag: item.tag,
              source: 'BWiki归环WIKI', // 署名（CC BY-NC-SA 要求）
              date: item.date || '', cover: DEFAULT_COVER,
              summary: item.summary, target: 'toast', targetId: '',
              status: 'published', publishTime: bwikiTime || Date.now(), sort: 1, // sort=1 排在人工维护的置顶资讯(sort=0)之后
              wikiUrl: item.wikiUrl, bwikiSyncTime: Date.now()
            }
          })
          stats.inserted++
        } else {
          stats.skippedNew++
        }
      }
    } catch (e) {
      stats.error = stats.error || ('条目同步失败[' + (item.name || item.title) + ']: ' + e.message)
    }
  }
  return stats
}

// ============ 主入口 ============

/** 兜底创建全部业务集合（幂等：已存在时 createCollection 抛错直接忽略）。
 *  云数据库集合不存在时 add/get 会直接报 collection not exists，
 *  data-migrate 未跑过的环境下由同步函数自愈建齐，避免活动/资讯写入全部失败。 */
async function ensureCollections() {
  const COLLECTIONS = [
    'news', 'activities', 'redeem_codes',            // 官方源 + BWiki 写入目标
    'characters', 'spirits',                          // BWiki 图鉴
    'wiki_sync_log',                                  // 同步留痕
    'config', 'subscribe_users'                       // 管理员判定 / 订阅推送
  ]
  await Promise.all(COLLECTIONS.map(name =>
    db.createCollection(name).catch(() => { /* 已存在 */ })
  ))
}

/** 管理员判定（与 feedback 云函数一致：config.adminOpenidList） */
async function isAdmin(openid) {
  if (!openid) return false
  try {
    const configRes = await db.collection('config').limit(1).get()
    if (configRes.data.length > 0) {
      const adminList = configRes.data[0].adminOpenidList || []
      return adminList.includes(openid)
    }
  } catch (e) { /* 忽略 */ }
  return false
}

exports.main = async (event) => {
  // 定时触发器（officialSyncTimer，每 30 分钟）→ 自动跑官方源同步
  const isTimer = event.Type === 'Timer' || event.TriggerName
  let action = event.action || 'preview'
  if (!event.action && isTimer) action = 'officialSync'

  try {
    // ---- 查询同步状态 ----
    if (action === 'status') {
      const result = []
      for (const col of ['characters', 'spirits', 'news', 'activities', 'redeem_codes']) {
        try {
          const res = await db.collection(col).count()
          result.push({ collection: col, count: res.total })
        } catch (e) {
          result.push({ collection: col, count: -1, error: '集合不存在' })
        }
      }
      let lastLog = null
      try {
        const logRes = await db.collection('wiki_sync_log').orderBy('time', 'desc').limit(1).get()
        if (logRes.data && logRes.data.length) lastLog = logRes.data[0]
      } catch (e) { /* 日志集合尚未创建 */ }
      return { code: 0, msg: 'ok', data: { collections: result, lastLog } }
    }

    // ---- QQ 频道机器人实时推送入口（预留；密钥未配置时默认关闭）----
    if (action === 'officialIngest') {
      const configRes = await db.collection('config').limit(1).get()
      const secret = (configRes.data[0] || {}).ingestSecret || ''
      if (!secret || String(event.secret || '') !== secret) {
        return { code: 403, msg: '入口未启用或密钥错误（需在 config 集合配置 ingestSecret）' }
      }
      const items = (Array.isArray(event.items) ? event.items : []).filter(i => i && i.title && i.content)
      if (!items.length) return { code: 400, msg: '缺少 items（[{title, content, time}]）' }
      const normalized = items.map(i => ({
        sourceKey: 'bot_' + String(i.sourceKey || i.title),
        sourceLabel: 'QQ频道机器人',
        title: makeTitle(String(i.content)),
        time: Number(i.time) || Date.now(),
        content: String(i.content),
        url: QQ_CHANNEL_URL
      }))
      const stats = await syncOfficialModule(normalized)
      return { code: 0, msg: '实时入库完成', data: stats }
    }

    // ---- 官方源：抓取解析（预览 / 同步共用）----
    if (action === 'officialPreview' || action === 'officialSync' ||
        ((action === 'preview' || action === 'sync') && (!event.modules || event.modules.indexOf('official') >= 0))) {
      const official = await fetchOfficial()
      const items = official.qq.list.concat(official.weibo.list)
        .sort((a, b) => b.time - a.time)

      if (action === 'officialPreview') {
        return {
          code: 0,
          msg: '官方源预览成功（未写数据库）',
          data: {
            sources: {
              qq: { count: official.qq.list.length, error: official.qq.error },
              weibo: { count: official.weibo.list.length, error: official.weibo.error }
            },
            items: items.slice(0, 20).map(i => ({ ...i, classified: classifyOfficialItem(i) }))
          }
        }
      }

      // 手动同步需管理员权限（config.adminOpenidList）；
      // 定时器 / 控制台云端测试（无 OPENID）跳过校验直接放行
      if (!isTimer) {
        const wxCtx = cloud.getWXContext()
        if (wxCtx.OPENID && !(await isAdmin(wxCtx.OPENID))) {
          return { code: 403, msg: '无权限：同步操作需管理员（config.adminOpenidList）' }
        }
      }

      // 同步入库（先兜底建齐集合，防止 collection not exists 导致全部写入失败）
      await ensureCollections()
      const officialStats = await syncOfficialModule(items)
      console.log('[wiki-sync] official', JSON.stringify(officialStats))

      // 定时器触发只跑官方源（BWiki 图鉴类仍由管理员手动全量同步，避免误插入）
      if (action === 'officialSync' && isTimer) {
        await writeSyncLog({ trigger: 'timer', officialStats })
        return { code: 0, msg: '官方源定时同步完成', data: officialStats }
      }
      if (action === 'officialSync') {
        await writeSyncLog({ trigger: 'manual', officialStats })
        return { code: 0, msg: '官方源同步完成', data: officialStats }
      }
      // action === 'sync' 且包含 official 模块：先入库官方源，再继续下方 BWiki 模块
      // （把 officialStats 挂到后续日志里）
      event.__officialStats = officialStats
    }

    if (action !== 'preview' && action !== 'sync') {
      return { code: 400, msg: '未知操作，支持 preview / sync / officialPreview / officialSync / officialIngest / status' }
    }

    // ---- BWiki：抓取 + 解析 ----
    const parsed = await fetchAll()

    if (action === 'preview') {
      return {
        code: 0,
        msg: '预览成功（未写数据库）',
        data: {
          characters: parsed.characters,
          spirits: parsed.spirits,
          news: parsed.news
        }
      }
    }

    // ---- BWiki：同步入库 ----
    const modules = Array.isArray(event.modules) && event.modules.length
      ? event.modules.filter(m => m !== 'official')
      : ['characters', 'spirits', 'news']
    const allowInsert = !!event.allowInsert

    // 集合兜底创建（news/characters/spirits 等）
    await ensureCollections()

    const stats = []
    for (const mod of modules) {
      if (!parsed[mod]) continue
      const r = await syncModule(mod, parsed[mod], allowInsert)
      stats.push(r)
      console.log('[wiki-sync]', JSON.stringify(r))
    }

    // 写同步日志留痕（含官方源统计）
    try {
      await db.collection('wiki_sync_log').add({
        data: { time: Date.now(), allowInsert, modules, stats, officialStats: event.__officialStats || null }
      })
    } catch (e) {
      console.error('[wiki-sync] 日志写入失败', e)
    }

    return {
      code: 0,
      msg: '同步完成（allowInsert=' + allowInsert + '）',
      data: {
        stats, officialStats: event.__officialStats || null,
        attribution: '数据来源：BWiki 归环WIKI（CC BY-NC-SA 4.0）、归环官方QQ频道、微博@归环官方'
      }
    }
  } catch (err) {
    console.error('[wiki-sync] 错误', err)
    return { code: 500, msg: '同步失败', error: err.message }
  }
}

/** 写同步日志（官方源单独跑时也留痕） */
async function writeSyncLog(extra) {
  try {
    await db.collection('wiki_sync_log').add({
      data: { time: Date.now(), modules: ['official'], stats: [], ...extra }
    })
  } catch (e) {
    console.error('[wiki-sync] 日志写入失败', e)
  }
}
