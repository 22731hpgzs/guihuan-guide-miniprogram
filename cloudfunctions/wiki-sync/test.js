/**
 * wiki-sync 解析器本地验证脚本（不依赖 wx-server-sdk）
 * 用真实抓取的 BWiki wikitext 片段验证 parseCharacters/parseSpirits/parseNews/hashId
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, 'index.js')
let src = fs.readFileSync(SRC, 'utf8')

// 替换云开发依赖为桩（仅本地测试用，逐行替换避免受行序/换行符影响）
src = src.replace("const cloud = require('wx-server-sdk')", 'const cloud = { init() {}, database() { return {} } }')
src = src.replace('cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })', '')
src = src.replace('const db = cloud.database()', '')
src = src.replace('const _ = db.command', '')
if (src.indexOf('wx-server-sdk') >= 0) { throw new Error('wx-server-sdk 未被成功替换') }

// 追加测试导出
src += '\nmodule.exports.__test = { parseCharacters, parseSpirits, parseNews, hashId, decodeNuxtPayload, findVecFeed, extractQQItems, isOfficialQQPoster, parseWeiboPosts, decodeEntities, extractRedeemCodes, extractActivityRange, classifyOfficialItem, makeTitle, bjDateStr };\n'

// 临时文件放系统临时目录（避免污染云函数目录，删除失败也不影响上传）
const TMP = require('path').join(require('os').tmpdir(), 'wiki-sync-test-' + Date.now() + '.js')
fs.writeFileSync(TMP, src)
const { __test } = require(TMP)
try { fs.unlinkSync(TMP) } catch (e) { /* 沙箱回收站清理失败可忽略，位于系统临时目录 */ }

let failed = 0
function assert(cond, msg) {
  if (cond) { console.log('  PASS', msg) } else { failed++; console.log('  FAIL', msg) }
}

// ===== 真实数据：颂灵者图鉴（含 "澎 " 名字尾随空格的边界情况）=====
const charWikitext = [
  '{{筛选项|0|0|查看全部}}',
  '{{颂灵者卡片|归还者|属性=光|稀有度=5|使灵=初}}',
  '{{颂灵者卡片|帕塔|属性=岩|稀有度=5|使灵=金羊毛}}',
  '{{颂灵者卡片|安娜塔|属性=冰|稀有度=5|使灵=莫伊莱}}',
  '{{颂灵者卡片|秋秋|属性=冰|稀有度=5|使灵=双子真祖}}',
  '{{颂灵者卡片|恩洛尔|属性=暗|稀有度=5|使灵=影犬}}',
  '{{颂灵者卡片|露露娅|属性=暗|稀有度=5|使灵=怪诞}}',
  '{{颂灵者卡片|澎 |属性=暗|稀有度=5|使灵=特里忒拉}}', // 注意名字后有空格
  '{{颂灵者卡片|艾丽卡|属性=火|稀有度=5|使灵=星火}}',
  '{{颂灵者卡片|修伊特|属性=光|稀有度=5|使灵=翼猊}}'
].join('\n')

console.log('== parseCharacters ==')
const chars = __test.parseCharacters(charWikitext)
assert(chars.length === 9, '解析出 9 个角色，实际 ' + chars.length)
const peng = chars.find(c => c.name === '澎')
assert(!!peng, '尾随空格的名字被 trim 成 "澎"')
assert(peng && peng.element === '暗' && peng.rarity === 5 && peng.spiritName === '特里忒拉', '"澎" 字段完整')
const first = chars[0]
assert(first.name === '归还者' && first.rarity === 5 && first.wikiUrl.indexOf('%E5%BD%92%E8%BF%98%E8%80%85') > 0, 'wikiUrl 正确编码')

// ===== 脏数据容错 =====
const dirtyChars = __test.parseCharacters('{{颂灵者卡片|残缺条目|属性=光}}\n{{颂灵者卡片|A|属性=光|稀有度=xx|使灵=B}}')
assert(dirtyChars.length === 0, '字段残缺/稀有度非法的条目被跳过')

// ===== 真实数据：使灵图鉴 =====
const spiritWikitext = [
  '{{使灵卡片|初|属性=光|颂灵者=归还者}}',
  '{{使灵卡片|金羊毛|属性=岩|颂灵者=帕塔}}',
  '{{使灵卡片|莫伊莱|属性=冰|颂灵者=安娜塔}}',
  '{{使灵卡片|双子真祖|属性=冰|颂灵者=秋秋}}',
  '{{使灵卡片|影犬|属性=暗|颂灵者=恩洛尔}}',
  '{{使灵卡片|怪诞|属性=暗|颂灵者=露露娅}}',
  '{{使灵卡片|特里忒拉|属性=暗|颂灵者=澎}}',
  '{{使灵卡片|星火|属性=火|颂灵者=艾丽卡}}',
  '{{使灵卡片|翼猊|属性=光|颂灵者=修伊特}}'
].join('\n')

console.log('== parseSpirits ==')
const spirits = __test.parseSpirits(spiritWikitext)
assert(spirits.length === 9, '解析出 9 个使灵，实际 ' + spirits.length)
assert(spirits[0].name === '初' && spirits[0].character === '归还者' && spirits[0].element === '光', '首条字段完整')

// ===== 真实数据：首页（活动+文章，PC/手机端镜像重复出现两次）=====
const newsWikitext = [
  '{{BOX|开始2}}',
  '{{标题|侧边|近期活动}}',
  '{{板块|活动|公测倒计时|2026年|待公布}}',
  '{{板块|活动|一周目测试招募|2026.03.30~04.14|PC删档测试}}',
  '{{板块|活动|WIKI建设活动|2026-04-02|长期}}',
  '{{BOX|结束}}',
  '{{板块|文章|公告|回归WIKI建设公告|WIKI正在建设中，欢迎共同完善！}}',
  '{{板块|文章|公告|编辑规范说明|编辑成员持续招募中！}}',
  '{{板块|文章|新手|回归新手入门|新手入门指南}}',
  // 手机端镜像重复（解析后必须去重）
  '{{板块|活动|公测倒计时|2026年|待公布}}',
  '{{板块|文章|公告|回归WIKI建设公告|WIKI正在建设中，欢迎共同完善！}}'
].join('\n')

console.log('== parseNews ==')
const news = __test.parseNews(newsWikitext)
assert(news.length === 6, 'PC/手机镜像去重后 6 条，实际 ' + news.length)
const act = news.find(n => n.title === '一周目测试招募')
assert(act && act.tag === '活动' && act.date === '2026.03.30~04.14' && act.summary.indexOf('PC删档测试') > 0, '活动条目字段完整')
const art = news.find(n => n.title === '回归WIKI建设公告')
assert(art && art.tag === '公告' && art.summary.indexOf('欢迎共同完善') > 0, '文章条目字段完整')

// ===== hashId 确定性（重复同步不重复插入的关键）=====
console.log('== hashId ==')
const h1 = __test.hashId('news', '一周目测试招募')
const h2 = __test.hashId('news', '一周目测试招募')
const h3 = __test.hashId('news', 'WIKI建设活动')
assert(h1 === h2, '同一标题生成的 _id 稳定一致')
assert(h1 !== h3 && h1.indexOf('bwiki_news_') === 0, '不同标题 _id 不同且前缀正确')

// ===== 官方源：QQ 频道 Nuxt 索引表解码（真实结构片段模拟）=====
console.log('== decodeNuxtPayload / extractQQItems ==')
// 模拟 Nuxt 索引表：nodes[0]=ShallowReactive 包装 → 根对象；数字值均为下标引用
const nuxtHtml = '<script type="application/json" data-nuxt-data="nuxt-app" data-ssr="true" id="__NUXT_DATA__">' +
  JSON.stringify([
    ['ShallowReactive', 1],                                   // 0: 根
    { data: 2 },                                              // 1: {data: ...}
    { ff679952: 3 },                                          // 2
    { data: 4 },                                              // 3
    { feedAttchInfo: 5, vecFeed: 6, token: '' },              // 4: 含 vecFeed
    {},                                                       // 5
    [7, 12],                                                  // 6: vecFeed 两条帖子
    { createTime: 8, contents: 9, poster: 10, id: 11 },       // 7: 帖子1（官方）
    '1786096820',                                             // 8
    { contents: [10 - 1] },                                   // 9: contents 占位（简化，下面真实结构在 case 里）
    { nick: '环宝①号', manage_tag: 13 },                      // 10: poster 官方
    'B_testfeed1',                                            // 11: feedId
    { nick: '路人玩家', manage_tag: 14 },                      // 12: 帖子2（玩家，应被过滤）
    { tag_name: '频道主' },                                    // 13
    { tag_name: null }                                        // 14
  ]) + '</script>'
try {
  const root = __test.decodeNuxtPayload(nuxtHtml)
  const feeds = __test.findVecFeed(root)
  assert(Array.isArray(feeds) && feeds.length === 2, 'vecFeed 解码出 2 条帖子，实际 ' + (feeds && feeds.length))
  assert(feeds[0].poster.nick === '环宝①号' && feeds[0].createTime === '1786096820', '帖子字段正确解引用')
  assert(__test.isOfficialQQPoster(feeds[0].poster), '环宝①号 判定为官方')
  assert(!__test.isOfficialQQPoster(feeds[1].poster), '路人玩家 被过滤')
} catch (e) {
  assert(false, 'Nuxt 解码异常: ' + e.message)
}

// ===== 官方源：微博聚合页解析 =====
console.log('== parseWeiboPosts ==')
const wbHtml = '<a class="post-link" href="/news/detail/5291589871862517.html">' +
  '<article><div class="meta"><div class="uname">归环官方</div>' +
  '<div class="time">2026-08-20 12:00<span class="src">来自 微博网页版</span></div></div>' +
  '<div class="post-text">#归环[超话]# 活动时间：2026年8月20日——2026年8月25日 兑换码：GUIH2026A &amp; 速来</div></article></a>'
const wbPosts = __test.parseWeiboPosts(wbHtml)
assert(wbPosts.length === 1, '解析出 1 条微博，实际 ' + wbPosts.length)
assert(wbPosts[0].sourceKey === 'wb_5291589871862517' && wbPosts[0].time === Date.UTC(2026, 7, 20, 4, 0), '微博唯一键与北京时间(12:00+8)正确')
assert(wbPosts[0].content.indexOf('&amp;') < 0 && wbPosts[0].content.indexOf('&') >= 0, 'HTML 实体已还原')

// ===== 官方源：兑换码提取 =====
console.log('== extractRedeemCodes ==')
let codes = __test.extractRedeemCodes('本次兑换码：GUIH2026A，速领！')
assert(codes.length === 1 && codes[0].code === 'GUIH2026A', '紧邻关键词的字母+数字串被识别为兑换码')
codes = __test.extractRedeemCodes('前往📕搜索🔍【REDLAND2026】进入话题页')
assert(codes.length === 0, '无兑换码关键词时不误判 REDLAND2026')
codes = __test.extractRedeemCodes('礼包码 AAAA 纯字母')
assert(codes.length === 0, '纯字母串不识别')
codes = __test.extractRedeemCodes('兑换码1：GUIH2026A / 兑换码2：TEST2026B')
assert(codes.length === 2, '多个兑换码全部识别')

// ===== 官方源：活动起止时间提取 =====
console.log('== extractActivityRange ==')
let range = __test.extractActivityRange('活动时间：2026年7月31日——2026年8月3日 上海')
assert(range && range.startTime === Date.UTC(2026, 6, 31, -8), '带年份起止日期解析正确(北京时间)')
assert(range.endTime === Date.UTC(2026, 7, 3, 15, 59), '无时分时结束时间补当日 23:59')
range = __test.extractActivityRange('招募时间：3月30日至4月14日')
assert(range && range.startTime === Date.UTC(new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear(), 2, 30, -8), '无年份默认当年')
range = __test.extractActivityRange('今天没有日期范围')
assert(range === null, '无范围返回 null')

// ===== 官方源：整体分类分流 =====
console.log('== classifyOfficialItem ==')
const c1 = __test.classifyOfficialItem({
  sourceKey: 'qq_x1', sourceLabel: 'QQ频道官方', title: '', time: Date.now(),
  content: '【有奖活动】限时兑换开启！\n兑换码：GUIH2026A\n活动时间：2026年8月20日——2026年8月25日'
})
assert(c1.redeems.length === 1 && c1.redeems[0].code === 'GUIH2026A', '分类出兑换码')
assert(!!c1.activity, '分类出活动（含起止时间+活动关键词）')
assert(c1.news.tag === '兑换码', '资讯标签优先标兑换码')
const c2 = __test.classifyOfficialItem({
  sourceKey: 'qq_x2', sourceLabel: 'QQ频道官方', title: '', time: Date.now(),
  content: '#归环[超话]# ∞锁屏入侵计划 04期丨已严肃换上《归环》最新壁纸∞'
})
assert(c2.redeems.length === 0 && !c2.activity && c2.news.tag === '公告', '普通官方动态 → 公告')

console.log(failed === 0 ? '\n全部通过 ✓' : '\n存在 ' + failed + ' 个失败 ✗')
process.exit(failed === 0 ? 0 : 1)
