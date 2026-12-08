# BWiki 数据同步（bwiki-sync 云函数）

把 BWiki 归环站（wiki.biligame.com/guihuan）的图鉴数据同步到云数据库，小程序读自己的库。

## 数据链路

```
BWiki 聚合页(颂灵者图鉴/使灵图鉴)
        │  云函数拉取 wikitext（带 UA+Referer 绕频控）
        ▼
解析 {{颂灵者卡片|帕塔|属性=岩|稀有度=5|使灵=金羊毛}} 模板
        │  按 name upsert
        ▼
云数据库 characters 集合（source='bwiki'）
        │  login.getCharacters（已有接口，零改动）
        ▼
小程序角色页 → util.mergeCharData 用本地 MOCK 补 cover/desc 等缺失字段
```

## 版本号对比（增量同步）

- 聚合页最新 `revid` 存在 `bwiki_sync_state` 集合（doc id：`bwiki_songlinger` / `bwiki_spirit`）
- 页面没被编辑 → revid 一致 → 整体跳过，只发 1 个请求
- 页面被编辑 → 拉全量 wikitext，逐条 upsert（只写解析出的字段，库内已有的 cover/desc/quote 保留）

## 部署步骤（一次性）

1. 微信开发者工具 → cloudfunctions/bwiki-sync → 右键「上传并部署：云端安装依赖」
2. 云开发控制台 → 数据库，确认创建集合：`characters`（已有）、`bwiki_sync_state`、`bwiki_sync_logs`
3. （建议）在 `config` 集合的 `adminOpenidList` 数组里加你的 openid，防止他人触发同步

## 调用方式

```js
// 预览（不入库，看解析效果）
wx.cloud.callFunction({ name: 'bwiki-sync', data: { action: 'inspect' } })
wx.cloud.callFunction({ name: 'bwiki-sync', data: { action: 'inspect', type: 'spirit' } })

// 正式同步（管理员；首次部署未配 adminOpenidList 时传 force: true）
wx.cloud.callFunction({ name: 'bwiki-sync', data: { action: 'sync' } })
wx.cloud.callFunction({ name: 'bwiki-sync', data: { action: 'sync', type: 'spirit' } })

// 查看最近 5 条同步记录
wx.cloud.callFunction({ name: 'bwiki-sync', data: { action: 'status' } })
```

返回示例：

```json
{ "code": 0, "data": { "type": "songlinger", "revid": 1234, "total": 9,
  "created": 6, "updated": 3, "failed": 0 } }
```

## 实测解析结果（2026-08-18）

颂灵者图鉴共 9 人：归还者/光·初、帕塔/岩·金羊毛、安娜塔/冰·莫伊莱、秋秋/冰·双子真祖、
恩洛尔/暗·影犬、露露娅/暗·怪诞、潆/暗·特里忒拉、艾丽卡/火·星火、修伊特/光·翼狮

## 已知边界

- **图片**：BWiki 图鉴卡片模板里不含图片文件名，本函数不搬图。角色封面继续走小程序内置图
  （mergeCharData 会用本地 MOCK 补齐）；BWiki 未来若补充独立角色页，可扩展解析
- **频控**：BWiki 有 WAF，函数已带浏览器 UA + Referer + 250ms 间隔；若返回「非 JSON」
  报错等几分钟再试
- **超时**：单次最多 60s（config.json），当前数据量（9 条）远用不到；若 BWiki 数据暴增
  到数百条，可拆分 type 分次同步
- **安全**：sync 需管理员（config.adminOpenidList），未配置时放行便于首次部署调试

## 定时同步（可选）

云开发控制台 → 云函数 bwiki-sync → 触发器 → 每天固定时间，请求参数：

```json
{ "action": "sync" }
```

定时触发器走的是 `const { OPENID } = cloud.getWXContext()` 为空的场景，此时建议在
`config` 集合配置好 adminOpenidList 并将定时器事件改为走 `event.Type === 'Timer'` 白名单放行
（当前版本定时触发需在 event 里带 `force: true`）。
