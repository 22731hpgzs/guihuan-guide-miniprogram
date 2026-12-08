/**
 * bake_mock.js - 抓取真实官方动态，导出可烘焙进 miniprogram/utils/mock.js 的数据
 * 输出：activities 数组（真实活动）+ news 数组（最新 20 条官方动态，hotNews 格式）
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
src += '\nmodule.exports.__test = { fetchOfficial, classifyOfficialItem };\n'

const TMP = path.join(require('os').tmpdir(), 'wiki-sync-bake-' + Date.now() + '.js')
fs.writeFileSync(TMP, src)
const { __test } = require(TMP)
try { fs.unlinkSync(TMP) } catch (e) {}

function pad(n) { return n < 10 ? '0' + n : '' + n }

;(async () => {
  const t = __test
  const official = await t.fetchOfficial()
  const items = official.qq.list.concat(official.weibo.list).sort((a, b) => b.time - a.time)

  // 全量活动（真实识别）
  const activities = []
  for (const item of items) {
    const c = t.classifyOfficialItem(item)
    if (c.activity) {
      activities.push({
        title: c.news.title.slice(0, 30),
        startTime: c.activity.startTime,
        endTime: c.activity.endTime,
        desc: (c.news.summary || '').slice(0, 60)
      })
    }
  }

  // 最新 20 条动态（hotNews 格式）
  const news = items.slice(0, 20).map((item, i) => {
    const c = t.classifyOfficialItem(item)
    const d = new Date(item.time)
    return {
      _id: 'ofc_' + item.sourceKey,
      title: c.news.title.slice(0, 40),
      tag: c.news.tag,
      source: '官方动态 · ' + item.sourceLabel,
      date: d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()),
      summary: (c.news.summary || '').slice(0, 80),
      url: item.url
    }
  })

  console.log(JSON.stringify({ activities, news }, null, 2))
})().catch(e => { console.error('烘焙失败:', e); process.exit(1) })
