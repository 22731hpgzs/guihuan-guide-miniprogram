/**
 * wiki-sync 官方源本地端到端预览（不依赖 wx-server-sdk，真实抓取线上页面）
 * 验证：QQ 频道解码 → 官方过滤 → 微博解析 → 分类分流，与云函数 officialPreview 一致
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, 'index.js')
let src = fs.readFileSync(SRC, 'utf8')
src = src.replace("const cloud = require('wx-server-sdk')", 'const cloud = { init() {}, database() { return {} }, openapi: {} }')
src = src.replace('cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })', '')
src = src.replace('const db = cloud.database()', '')
src = src.replace('const _ = db.command', '')
if (src.indexOf('wx-server-sdk') >= 0) { throw new Error('wx-server-sdk 未被成功替换') }
src += '\nmodule.exports.__test = { fetchOfficial, classifyOfficialItem, makeTitle };\n'

const TMP = path.join(require('os').tmpdir(), 'wiki-sync-preview-' + Date.now() + '.js')
fs.writeFileSync(TMP, src)
const { __test } = require(TMP)
try { fs.unlinkSync(TMP) } catch (e) { /* 忽略 */ }

;(async () => {
  const t = __test
  const official = await t.fetchOfficial()

  console.log('===== 数据源抓取结果 =====')
  console.log('QQ 频道  :', official.qq.error ? '❌ ' + official.qq.error : '✅ 官方帖 ' + official.qq.list.length + ' 条')
  console.log('微博聚合页:', official.weibo.error ? '❌ ' + official.weibo.error : '✅ ' + official.weibo.list.length + ' 条')

  const items = official.qq.list.concat(official.weibo.list).sort((a, b) => b.time - a.time)
  console.log('\n===== 官方动态分类预览（最新 15 条）=====')
  for (const item of items.slice(0, 15)) {
    const c = t.classifyOfficialItem(item)
    const marks = []
    if (c.redeems.length) marks.push('兑换码×' + c.redeems.length + '(' + c.redeems.map(r => r.code).join(',') + ')')
    if (c.activity) marks.push('活动[' + new Date(c.activity.startTime).toISOString().slice(0, 10) + '~' + new Date(c.activity.endTime).toISOString().slice(0, 10) + ']')
    if (!marks.length) marks.push('仅资讯')
    console.log(
      new Date(item.time + 8 * 3600 * 1000).toISOString().slice(0, 10),
      '|', item.sourceLabel,
      '|', item.title.slice(0, 24),
      '|', marks.join(' ')
    )
  }

  // 汇总所有识别出的兑换码与活动（含历史）
  let codes = 0, acts = []
  for (const item of items) {
    const c = t.classifyOfficialItem(item)
    codes += c.redeems.length
    if (c.activity) acts.push(c.news.title + ' [' + new Date(c.activity.startTime).toISOString().slice(0, 10) + '~' + new Date(c.activity.endTime).toISOString().slice(0, 10) + ']')
  }
  console.log('\n===== 汇总 =====')
  console.log('识别出兑换码:', codes, '个')
  console.log('识别出活动:')
  acts.forEach(a => console.log('  -', a))
})().catch(e => { console.error('预览失败:', e); process.exit(1) })
