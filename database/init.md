# 归环攻略组小程序 - 云开发数据库初始化模板

> 本文档定义全部数据库集合的字段结构、索引配置、读写权限。
> 在微信云开发控制台 → 数据库中手动创建集合，或通过云函数批量初始化。

---

## 一、集合总览

### 一期上线集合（11个）

| 集合名 | 说明 | 主要操作 |
|--------|------|----------|
| config | 全局配置（版本、灰度、CDN、预警阈值、关键词词库） | 读 |
| map_config | 互动地图开关（独立隔离集合，仅云函数读写，2026-12-11 新增） | 读写 |
| users | 用户信息 | 读写 |
| banners | 首页轮播Banner | 读 |
| articles | 攻略文章 | 读 |
| article_likes | 文章点赞记录（每用户每篇一次，支撑真实点赞数） | 读写 |
| characters | 角色数据 | 读 |
| spirits | 使灵图鉴（任务29迁移） | 读 |
| news | 官方热点资讯（任务29迁移） | 读 |
| pvs | PV视频列表 | 读 |
| map_regions | 地图区域 | 读 |
| map_layers | 地图图层 | 读 |
| map_markers | 地图点位 | 读写 |
| user_map_progress | 用户地图收集进度 | 读写 |
| user_favorites | 用户收藏 | 读写 |
| feedbacks | 反馈工单 | 读写 |
| track_events | 埋点事件 | 写 |
| alert_log | 资源预警日志 | 读写 |

### 二期上线集合（5个Wiki库 + 订阅）

| 集合名 | 说明 |
|--------|------|
| wiki_items | 物品词条库 |
| wiki_quests | 任务词条库 |
| wiki_npcs | NPC词条库 |
| wiki_monsters | 怪物/敌人词条库 |
| wiki_achievements | 成就词条库 |
| subscriptions | 资讯订阅记录 |

### 三期上线集合（2个）

| 集合名 | 说明 |
|--------|------|
| submissions | 玩家投稿 |
| poster_stats | 海报生成统计 |

---

## 二、各集合字段定义

### 1. config（全局配置，仅1条文档）

| 字段名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| _id | string | 是 | 文档ID，固定为 "global" |
| minVersion | string | 是 | 最低支持小程序版本，如 "1.0.0" |
| grayUserList | array\<string\> | 是 | 灰度白名单openid数组，默认 [] |
| adminOpenidList | array\<string\> | 是 | 管理员openid数组，默认 [] |
| darkModeLocked | boolean | 是 | 是否锁定深色模式，固定 true |
| tileMaxZoom | int | 是 | 瓦片最大层级，默认 6 |
| tileMinZoom | int | 是 | 瓦片最小层级，默认 0 |
| resourceAlertThreshold | float | 是 | 资源预警阈值，默认 0.2 |
| currentGameVersion | string | 是 | 当前游戏版本号，如 "v2.1.0" |
| tileCDNDomain | string | 是 | 瓦片CDN域名 |
| alertWebhook | string | 否 | 企业微信群预警Webhook地址 |
| spoilerDefaultOn | boolean | 是 | 剧透保护默认开启，true |
| spoilerKeywords | array\<string\> | 是 | 未公开测试内容关键词数组，运营可在线增删 |
| publicBetaDate | string | 否 | 公测目标日期，如 "2026-12-31" |
| grayFeatureConfig | object | 否 | 灰度用户精细化功能配置 |

**索引**：无需额外索引（仅1条文档）

**权限**：所有用户可读，仅管理员可写

**初始化文档**：
```json
{
  "_id": "global",
  "minVersion": "1.0.0",
  "grayUserList": [],
  "adminOpenidList": [],
  "darkModeLocked": true,
  "tileMaxZoom": 6,
  "tileMinZoom": 0,
  "resourceAlertThreshold": 0.2,
  "currentGameVersion": "v2.1.0",
  "tileCDNDomain": "https://cdn.guihuan-guide.com",
  "alertWebhook": "",
  "spoilerDefaultOn": true,
  "spoilerKeywords": ["内测泄露", "未公开剧情", "测试服爆料"],
  "publicBetaDate": "2026-12-31"
}
```

---

### 2. users（用户）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户唯一标识，**唯一索引** |
| nickName | string | 昵称（按需授权） |
| avatarUrl | string | 头像URL |
| createTime | date | 注册时间 |
| lastLoginTime | date | 最后登录时间 |
| loginCount | int | 登录次数 |
| isGray | boolean | 是否灰度用户（冗余字段） |
| metadata | object | 扩展信息 { isGray: boolean } |

**索引**：
- `openid` 唯一索引（登录查询）

**权限**：仅创建者可读写

---

### 3. banners（首页轮播）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| title | string | 标题 |
| subtitle | string | 副标题 |
| image | string | 图片CDN地址 |
| link | string | 跳转路径（内页/外链） |
| sort | int | 排序（升序） |
| status | string | published/draft |
| startTime | date | 展示开始时间 |
| endTime | date | 展示结束时间 |

**索引**：`status` + `sort` 复合索引

**权限**：所有用户可读，仅管理员可写

---

### 4. article_likes（文章点赞记录）

> 用于保证点赞数据真实：每个用户对每篇文章只能有一条记录，`articles.likeCount` 由该表增删驱动。

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 点赞用户openid |
| articleId | string | 文章ID |
| createTime | date | 点赞时间 |

**索引**：
- `openid` + `articleId` 唯一复合索引（防重复点赞）
- `articleId` 单字段索引（统计/反查）

**权限**：仅云函数读写（客户端不直接访问）

---

### 5. articles（攻略文章）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| title | string | 攻略标题 |
| summary | string | 摘要 |
| cover | string | 封面图 |
| content | string | 富文本HTML内容 |
| sections | array | 分段内容 [{title, content, type, isSpoiler}] |
| category | string | 分类：character/beginner/story/team/map |
| author | string | 作者 |
| characterId | string | 关联角色ID（可选） |
| isFeatured | boolean | 是否编辑精选 |
| isSpoiler | boolean | 是否含剧透 |
| version | string | 数据归属游戏版本 |
| status | string | published/draft/deprecated |
| viewCount | int | 浏览量 |
| likeCount | int | 点赞数 |
| publishTime | date | 发布时间 |
| createTime | date | 创建时间 |

**索引**：
- `status` + `category` + `publishTime` 复合索引
- `characterId` 单字段索引
- `version` 单字段索引

**权限**：所有用户可读，仅管理员可写

---

### 6. characters（角色）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| name | string | 角色名称 |
| alias | array\<string\> | 别名（用于模糊搜索） |
| rarity | int | 稀有度 3/4/5 |
| element | string | 元素：fire/water/wind/thunder/ice/light/dark |
| elementName | string | 元素中文名 |
| faction | string | 阵营ID |
| factionName | string | 阵营中文名 |
| weapon | string | 武器类型 |
| cv | string | 声优 |
| description | string | 基础介绍 |
| avatar | string | 头像/半身立绘CDN |
| cover | string | 详情页大图 |
| gallery | array\<string\> | 立绘轮播图数组 |
| skills | array | 技能列表 [{name, type, desc}] |
| buildImage | string | 养成一图流CDN |
| version | string | 数据版本 |
| status | string | published/draft |
| sort | int | 排序 |

**索引**：
- `status` + `rarity` 降序复合索引
- `name` 单字段索引（搜索）
- `element` + `faction` 复合索引（筛选）

**权限**：所有用户可读，仅管理员可写

> **任务29 迁移说明**：当前线上 characters 集合使用本地 `miniprogram/utils/mock.js` 的字段结构
> （_id/name/nameEn/rarity/element/elementEn/faction/position/role/weapon/gender/cover/portrait/
> spiritName/spiritEn/spiritCover/desc/quote/skills），并补充 `status: 'published'` 与 `updateTime`。
> `thumb`（列表缩略图）、`hd`（详情高清图）为可选字段，接入 CDN 后填写；
> 未填写时小程序读取层自动回退 cover（详见 utils/util.js 的 getThumb/getHD）。
> 迁移方式二选一：
> 1. 控制台导入：使用 `database/characters.json`（每行一条文档）；
> 2. 云函数：部署 `cloudfunctions/data-migrate` 后以 action=seed 调用（幂等，可重复执行）。

---

### 6a. spirits（使灵图鉴 · 任务29 新增）

| 字段名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| _id | string | 是 | 文档ID，如 "ori"、"moira" |
| name | string | 是 | 使灵名称 |
| nameEn | string | 是 | 英文名 |
| element | string | 是 | 元素：光/岩/冰/暗/火/水 |
| character | string | 是 | 契约角色名 |
| cover | string | 是 | 列表小图 |
| thumb | string | 否 | 列表缩略图（CDN 压缩图，未填回退 cover） |
| portrait | string | 是 | 高清立绘 |
| desc | string | 是 | 使灵介绍 |
| status | string | 是 | published/draft |
| updateTime | long | 是 | 数据更新时间戳 |

**索引**：`status` 单字段索引；`character` 单字段索引（反查契约角色）

**权限**：所有用户可读，仅管理员可写

**迁移数据**：`database/spirits.json` 或 data-migrate 云函数（共 8 条，来源 mock.js）

---

### 6b. news（官方热点资讯 · 任务29 新增）

| 字段名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| _id | string | 是 | 文档ID，如 "n1"、"n0_recruit" |
| title | string | 是 | 资讯标题 |
| tag | string | 是 | 标签：官方PV/官方公告/测试回顾/招募公告 |
| source | string | 是 | 来源 |
| date | string | 是 | 展示日期，如 "2026.07.08" |
| cover | string | 是 | 封面小图 |
| thumb | string | 否 | 列表缩略图（未填回退 cover） |
| summary | string | 是 | 摘要 |
| target | string | 是 | 跳转类型：pv/toast |
| targetId | string | 否 | 跳转目标ID（PV id 等） |
| status | string | 是 | published/draft |
| publishTime | long | 是 | 发布时间戳 |
| sort | int | 是 | 排序（小的靠前） |

**索引**：`status` + `sort` 升序 + `publishTime` 降序复合索引

**权限**：所有用户可读，仅管理员可写

**迁移数据**：`database/news.json` 或 data-migrate 云函数（共 5 条，来源 mock.js hotNews）

---

### 7. pvs（PV视频）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| title | string | PV标题 |
| cover | string | 封面图CDN（≤200KB） |
| videoUrl | string | B站/腾讯视频官方源链接 |
| source | string | 来源平台：bilibili/tencent |
| sourceName | string | 来源中文名 |
| type | string | 类型：pv/character/story |
| typeName | string | 类型中文名 |
| publishTime | date | 发布时间 |
| status | string | published/draft |

**索引**：`status` + `publishTime` 降序

**权限**：所有用户可读，仅管理员可写

---

### 8. map_regions（地图区域）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| name | string | 区域名称 |
| regionId | string | 区域标识（如 region_mengde），**唯一索引** |
| version | string | 开放版本 |
| tiles | array | 瓦片CDN路径数组 |
| worldSize | object | 底图原始宽高 {width, height} |
| unlock | string | 主线解锁条件描述 |
| status | string | published/draft |
| sort | int | 排序 |

**索引**：
- `regionId` 唯一索引
- `version` 单字段索引
- `status` + `version` 复合索引

**权限**：所有用户可读，仅管理员可写

---

### 9. map_layers（地图图层）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| name | string | 图层名称（宝箱/任务/材料等） |
| layerId | string | 图层标识，**唯一索引** |
| icon | string | 字符图标（`✦ ▣ ⚔ ◉` 等），**仅作为图片加载失败时的兜底** |
| iconImage | string | 真实图片图标：`cloud://` fileID / `https://` / 包内 `/images/map/xxx.png`；留空由小程序按 layerId 自动用内置图标（2026-12-11 新增） |
| color | string | 点位颜色（hex），用于图片状态环 |
| defaultVisible | boolean | 默认是否展示 |
| sort | int | 排序 |

**索引**：`layerId` 唯一索引

**权限**：所有用户可读，仅管理员可写

---

### 10. map_markers（地图点位）⭐核心集合

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| regionId | string | 所属区域ID |
| layerId | string | 图层ID |
| x | float | 底图像素X坐标 |
| y | float | 底图像素Y坐标 |
| lon | float | 经度（WGS84，EPSG:4326） |
| lat | float | 纬度（WGS84，EPSG:4326） |
| title | string | 点位名称 |
| desc | string | 富文本描述 |
| iconImage | string | 单个点位覆盖所属类型的图标；留空则用 `map_layers.iconImage`（2026-12-11 新增） |
| relatedArticleId | string | 关联攻略ID |
| version | string | 归属游戏版本 |
| isSpoiler | boolean | 是否剧透点位 |
| status | string | draft/published/deprecated |
| contributor | string | 录入人openid |
| createTime | date | 创建时间 |
| updateTime | date | 更新时间 |

**索引**（重要）：
- `version` 单字段索引（按版本过滤）
- `regionId` + `version` **复合索引**（实际查询常按区域+版本组合过滤，防止全表扫描）
- `layerId` 单字段索引（按图层过滤）
- `status` 单字段索引（过滤deprecated）
- `regionId` + `layerId` + `status` + `version` 联合索引（地图加载核心查询）

**权限**：所有用户可读，仅管理员可写

---

### 11. user_map_progress（用户地图收集进度）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户openid |
| markerId | string | 点位ID |
| version | string | 收集时游戏版本 |
| collectedAt | date | 收集时间戳 |

**索引**：
- `openid` + `markerId` 唯一复合索引（防重复收集）
- `openid` 单字段索引（查询用户进度）

**权限**：仅创建者可读写

---

### 12. user_favorites（用户收藏）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户openid |
| targetType | string | 收藏类型：article/character |
| targetId | string | 收藏内容ID |
| createTime | date | 收藏时间 |

**索引**：
- `openid` + `targetType` + `targetId` 唯一复合索引（防重复收藏）
- `openid` + `createTime` 降序复合索引（收藏列表）

**权限**：仅创建者可读写

---

### 13. feedbacks（反馈工单）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 提交者openid |
| type | string | 类型：map_error/content_error/suggestion/other |
| desc | string | 文字描述 |
| imgUrls | array\<string\> | 截图fileID数组（最多3张） |
| contentId | string | 关联内容ID（如点位ID） |
| status | string | pending/done |
| adminNote | string | 运营处理备注 |
| processTime | date | 处理时间 |
| createTime | date | 提交时间 |

**索引**：
- `openid` + `createTime` 降序（我的反馈）
- `status` + `createTime` 降序（运营处理）

**权限**：用户可读自己的，仅管理员可写status/adminNote

---

### 14. track_events（埋点事件）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户openid |
| event | string | 事件名（map_open/article_view等） |
| params | object | 事件参数 |
| page | string | 触发页面路径 |
| timestamp | long | 客户端时间戳 |
| createTime | date | 服务端写入时间 |
| clientInfo | object | 客户端信息 {platform, model, system, version} |

**索引**：
- `event` + `createTime` 降序复合索引（事件分析）
- `openid` 单字段索引（用户行为）
- `createTime` 单字段索引（时间范围查询，月度归档用）

**权限**：仅管理员可读，所有用户可写（仅新增）

---

### 15. alert_log（资源预警日志）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| executionId | string | 执行批次ID |
| status | string | success/failed/alert |
| alerts | array | 预警详情列表 |
| alertCount | int | 预警数量 |
| channel | string | 推送渠道：webhook+log/log_only/no_alert |
| error | string | 错误信息（失败时） |
| stack | string | 错误堆栈 |
| retried | boolean | 是否已重试 |
| read | boolean | 运营是否已读 |
| time | date | 执行时间 |

**索引**：`status` + `time` 降序复合索引

**权限**：仅管理员可读写

---

### 16. wiki_items / wiki_quests / wiki_npcs / wiki_monsters / wiki_achievements（二期Wiki五库）

五库共用统一结构：

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| title | string | 词条名称 |
| alias | array\<string\> | 别名（模糊搜索） |
| type | string | 词条类型（item/quest/npc/monster/achievement） |
| image | string | 词条图片CDN |
| content | string | 富文本正文 |
| attributes | array | 属性表 [{key, value}] |
| relatedIds | array\<string\> | 关联词条ID列表（≤3层无循环） |
| version | string | 所属游戏版本 |
| isOutdated | boolean | 是否过期（数据可能变更） |
| viewCount | int | 浏览量 |
| status | string | published/draft |
| createTime | date | 创建时间 |
| updateTime | date | 更新时间 |

**索引**：
- `title` 单字段索引（搜索）
- `alias` 单字段索引（别名搜索）
- `status` + `viewCount` 降序（热门词条）
- `version` 单字段索引

**权限**：所有用户可读，仅管理员可写

---

### 17. subscriptions（二期 - 资讯订阅）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户openid |
| templateId | string | 订阅消息模板ID |
| status | string | active/cancelled |
| subscribeTime | date | 订阅时间 |

**索引**：`openid` + `templateId` 唯一复合索引

**权限**：仅创建者可读写

---

### 18. submissions（三期 - 玩家投稿）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 投稿者openid |
| type | string | 投稿类型：guide/story/team/other |
| title | string | 标题 |
| content | string | 正文 |
| images | array\<string\> | 配图fileID数组（最多9张） |
| status | string | pending/approved/rejected |
| adminNote | string | 审核备注（驳回原因） |
| createTime | date | 投稿时间 |
| reviewTime | date | 审核时间 |

**索引**：
- `openid` + `createTime` 降序（我的投稿）
- `status` + `createTime` 降序（审核队列）

**权限**：用户可读自己的，仅管理员可写status

---

### 19. poster_stats（三期 - 海报统计）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 生成者openid |
| type | string | 海报类型：article/character/map |
| sourceId | string | 来源内容ID |
| fileId | string | 海报云存储fileID |
| createTime | date | 生成时间 |

**索引**：`type` + `createTime` 降序

**权限**：仅管理员可读

---

## 三、数据库权限配置

在云开发控制台 → 数据库 → 集合 → 权限设置中，选择"自定义安全规则"：

### 公开只读集合（banners/articles/characters/pvs/map_*/wiki_*）
```json
{
  "read": true,
  "write": false
}
```

### 用户私有集合（users/user_favorites/user_map_progress）
```json
{
  "read": "doc.openid == auth.openid",
  "write": "doc.openid == auth.openid"
}
```

### 反馈集合（用户可创建，只能读自己的）
```json
{
  "read": "doc.openid == auth.openid",
  "write": "doc.openid == auth.openid || doc._id == null"
}
```

### 埋点集合（仅可新增，不可读改删）
```json
{
  "read": false,
  "write": "doc._id == null"
}
```

### 配置集合（仅管理员可写，通过云函数操作）
```json
{
  "read": true,
  "write": false
}
```

---

## 四、索引创建语句（云函数批量执行参考）

可通过云函数或云开发控制台数据库索引管理界面创建：

```javascript
// 索引创建参考（在云开发控制台手动创建或通过db.createCollectionIndex）
const indexes = [
  // users
  { collection: 'users', keys: { openid: 1 }, unique: true },
  // articles
  { collection: 'articles', keys: { status: 1, category: 1, publishTime: -1 } },
  { collection: 'articles', keys: { characterId: 1 } },
  { collection: 'articles', keys: { version: 1 } },
  // article_likes（真实点赞，防重复）
  { collection: 'article_likes', keys: { openid: 1, articleId: 1 }, unique: true },
  { collection: 'article_likes', keys: { articleId: 1 } },
  // characters
  { collection: 'characters', keys: { status: 1, rarity: -1 } },
  { collection: 'characters', keys: { name: 1 } },
  { collection: 'characters', keys: { element: 1, faction: 1 } },
  // spirits（任务29）
  { collection: 'spirits', keys: { status: 1 } },
  { collection: 'spirits', keys: { character: 1 } },
  // news（任务29）
  { collection: 'news', keys: { status: 1, sort: 1, publishTime: -1 } },
  // map_markers - 核心索引
  { collection: 'map_markers', keys: { version: 1 } },
  { collection: 'map_markers', keys: { regionId: 1, version: 1 } },
  { collection: 'map_markers', keys: { layerId: 1 } },
  { collection: 'map_markers', keys: { status: 1 } },
  { collection: 'map_markers', keys: { regionId: 1, layerId: 1, status: 1, version: 1 } },
  // map_regions
  { collection: 'map_regions', keys: { regionId: 1 }, unique: true },
  { collection: 'map_regions', keys: { version: 1 } },
  // map_layers
  { collection: 'map_layers', keys: { layerId: 1 }, unique: true },
  // user_map_progress
  { collection: 'user_map_progress', keys: { openid: 1, markerId: 1 }, unique: true },
  { collection: 'user_map_progress', keys: { openid: 1 } },
  // user_favorites
  { collection: 'user_favorites', keys: { openid: 1, targetType: 1, targetId: 1 }, unique: true },
  { collection: 'user_favorites', keys: { openid: 1, createTime: -1 } },
  // feedbacks
  { collection: 'feedbacks', keys: { openid: 1, createTime: -1 } },
  { collection: 'feedbacks', keys: { status: 1, createTime: -1 } },
  // track_events
  { collection: 'track_events', keys: { event: 1, createTime: -1 } },
  { collection: 'track_events', keys: { createTime: -1 } },
  // wiki五库
  { collection: 'wiki_items', keys: { title: 1 } },
  { collection: 'wiki_items', keys: { status: 1, viewCount: -1 } },
  { collection: 'wiki_quests', keys: { title: 1 } },
  { collection: 'wiki_npcs', keys: { title: 1 } },
  { collection: 'wiki_monsters', keys: { title: 1 } },
  { collection: 'wiki_achievements', keys: { title: 1 } }
]
```

---

## 五、数据生命周期管理

| 数据类型 | 保留策略 | 清理方式 |
|----------|----------|----------|
| track_events | 保留90天 | 月度归档/删除 |
| feedbacks（已完成） | 保留180天 | 月度归档 |
| alert_log | 保留30天 | 自动清理 |
| user_map_progress | 永久保留 | 注销时删除 |
| user_favorites | 永久保留 | 注销时删除 |
| map_markers | 全版本永久保留 | deprecated标记，不物理删除 |
| 海报云存储文件 | 保留30天 | 月度清理临时文件 |

---

## 六、BWiki 数据同步（wiki-sync 云函数）

> 数据来源：BWiki 归环WIKI（wiki.biligame.com/guihuan，MediaWiki 架构，玩家自建非官方）。
> 内容协议 **CC BY-NC-SA 4.0**：本项目为非盈利粉丝作品（NC 兼容），同步数据自带 source / wikiUrl 字段署名，展示侧应保留来源标注。

### 6.1 同步机制

| 项目 | 说明 |
|------|------|
| 抓取通道 | 云函数内用 Node 内置 https 直连 BWiki api.php（服务端不受小程序域名白名单限制） |
| 抓取页面 | 颂灵者图鉴（颂灵者卡片模板）、使灵图鉴（使灵卡片）、首页（板块-活动 + 板块-文章，PC/手机镜像自动去重） |
| 同步策略 | 按 name/title 匹配既有文档 → 仅更新白名单字段；新条目默认跳过，allowInsert: true 才新增 |
| 不变式 | 永不删除文档、永不覆盖本地维护的 cover/desc/skills 等字段 |
| 幂等性 | 新增文档 _id 由标题哈希生成（bwiki_char_* / bwiki_spirit_* / bwiki_news_*），重复同步只更新不重复插入 |

### 6.2 调用方式（开发者工具云函数面板）

1. preview：{ action: 'preview' } —— 只返回解析结果，不写库（首次必用）
2. sync：{ action: 'sync' } —— 只更新既有条目（最安全）
3. sync：{ action: 'sync', allowInsert: true } —— 更新 + 新增未收录条目（封面回退 logo）
4. sync：{ action: 'sync', modules: ['characters'] } —— 只同步指定模块
5. status：{ action: 'status' } —— 各集合文档数 + 最近一次同步日志

### 6.3 同步新增字段（均可选）

| 集合 | 新增字段 | 说明 |
|------|----------|------|
| characters | wikiUrl / bwikiSyncTime / source | 溯源链接、同步时间戳、来源标记（bwiki） |
| spirits | wikiUrl / bwikiSyncTime / source | 同上 |
| news | wikiUrl / bwikiSyncTime | 既有条目只补溯源字段；新增条目 source=BWiki归环WIKI、sort=1（排在人工维护的置顶资讯之后） |
| wiki_sync_log | time / allowInsert / modules / stats | 每次同步留痕，用于 status 回查 |

### 6.4 wiki_sync_log 集合字段

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| time | number | 同步时间戳 |
| allowInsert | boolean | 本次是否允许新增 |
| modules | array | 本次同步的模块 |
| stats | array | 每模块 {fetched, updated, inserted, skippedNew, error} |

### 6.5 风险与约定

- BWiki 处于建设初期，页面模板结构可能变动；解析器带严格字段校验，解析失败仅该模块返回 error，不影响其他模块与线上读取。
- 请保持低频同步（建议每日 ≤ 1 次），云端已有缓存数据，读取不依赖 BWiki 可用性。
- 生命周期：wiki_sync_log 保留最近 50 条，超出后删除旧记录。
- 本地验证：cloudfunctions/wiki-sync/test.js（node 直接运行，12 项断言覆盖真实 wikitext 样本与脏数据边界）。

---

## 七、兑换码与活动日历（feedback / resource-alert 云函数扩展）

> 功能：兑换码聚合页（packageA/pages/redeem）与活动日历页（packageA/pages/calendar）。
> 数据接口全部挂在 feedback 云函数（多 action 模式），活动巡检提醒复用 resource-alert 云函数。

### 7.1 新增集合

#### redeem_codes（兑换码）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| code | string | 码值（必填，唯一业务键） |
| source | string | 来源（如 官方直播/公众号，可空） |
| reward | string | 奖励内容（必填） |
| expireTime | number | 过期时间毫秒时间戳；0 = 长期有效 |
| status | string | published / deleted（软删除，列表查询自动过滤） |
| createTime | date | 创建时间（db.serverDate） |
| deleteTime | date | 删除时间（软删除时写入） |

#### activities（活动）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| title | string | 活动名称 |
| startTime | number | 开始时间毫秒时间戳 |
| endTime | number | 结束时间毫秒时间戳 |
| desc | string | 活动说明 |
| status | string | published / deleted（软删除） |
| notifiedBeforeStart | boolean | 开始前1小时提醒已发送标记（防重复推送） |
| remindTime | date | 提醒发送时间（回查用） |
| createTime | date | 创建时间 |

#### subscribe_users（订阅授权记录）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| openid | string | 用户 openid |
| template | string | 订阅类型：redeem（兑换码上新）/ activity（活动开始前提醒） |
| status | string | accept / reject / expired（43101 未授权或额度用完时标记，用户重新订阅后恢复 accept） |
| acceptCount | number | 累计授权次数 |
| updateTime | date | 最近授权时间 |

#### subscribe_push_log（兑换码推送留痕）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| _id | string | 自动生成 |
| template | string | 推送类型（redeem） |
| total / success / fail / unauthorized | number | 推送统计 |
| reason | string | 降级原因（如未配置模板ID） |
| code | string | 关联的兑换码 |
| time | date | 推送时间 |

### 7.2 推荐索引

```javascript
db.collection('redeem_codes').createIndex({ status: 1, createTime: -1 })
db.collection('activities').createIndex({ status: 1, startTime: -1 })
db.collection('subscribe_users').createIndex({ template: 1, status: 1 })
db.collection('subscribe_push_log').createIndex({ time: -1 })
```

权限建议：四个集合均为「仅创建者可读写」以上限制（读写全部走云函数，客户端无需直接访问）。
subscribe_push_log 保留最近 50 条即可，超出可清理旧记录。

### 7.3 feedback 云函数新增 action

| action | 权限 | 说明 |
|--------|------|------|
| checkAdmin | 公开 | 返回当前用户是否管理员（前端控制管理入口显隐） |
| getRedeemCodes | 公开 | 兑换码列表（published，按创建时间倒序，附 expired 标注） |
| addRedeemCode | isAdmin | 新增兑换码，成功后向已授权用户推送订阅消息（推送降级不影响新增） |
| removeRedeemCode | isAdmin | 软删除兑换码 |
| getActivities | 公开 | 活动列表（published，按开始时间倒序，前端本地缓存10分钟） |
| addActivity / updateActivity / removeActivity | isAdmin | 活动增改删（update 改 startTime 会重置提醒标记） |
| saveSubscribeAuth | 公开 | 记录用户订阅授权结果（accept/reject） |

### 7.4 resource-alert 云函数新增触发器

config.json 新增 activityRemindCheck 触发器（每 30 分钟执行一次，cron: 0 *&#47;30 * * * * *）：
巡检「已发布 + 未提醒 + 开始时间在 (now, now+1小时]」的活动，向 subscribe_users 中
template='activity' 且 status='accept' 的用户发送订阅消息，发送后标记
notifiedBeforeStart=true（无论成败，绝不重复推送）。结果写入 alert_log（kind='activity_remind'）。

注意：修改触发器后需在开发者工具中重新上传该云函数并勾选「上传触发器」。

### 7.5 订阅消息模板配置（2026-12-11 已完成）

1. mp.weixin.qq.com → 功能 → 订阅消息 → 申请两个模板（兑换码上新 / 活动开始提醒）
2. 前端：miniprogram/utils/config.js → SUBSCRIBE_TEMPLATES.redeem / .activity 填入模板 ID
3. 服务端：config 集合文档增加字段 subscribeTemplates: { redeem: '模板ID', activity: '模板ID' }
4. 模板字段约定（不匹配时单条发送失败，自动降级记录日志）：
   - redeem：thing1（标题）/ thing2（奖励内容）/ time3（时间）
   - activity：thing1（活动名）/ time2（开始时间）/ thing3（提示语）
5. 未配置模板时：推送自动跳过并写日志，主流程（新增/巡检）不受影响；
   前端「上新提醒 / 活动提醒」入口也会**按对应模板 ID 自动隐藏**，不向玩家或审核员暴露
   `utils/config.js`、`SUBSCRIBE_TEMPLATES` 等开发内部提示，也不留下点了没功能的按钮。
   模板 ID 填入后重新编译，入口自动出现，无需改页面代码。
6. 当前配置（2026-12-11，前端与云端 `config.subscribeTemplates` 两处**必须一致**；模板对应关系已由用户确认）：
   - redeem（**兑换码上新提醒**）：`ICeWQBVdro7SPaNAojhCGlolRNslu_z-YoGdEOfN_Ic`
   - activity（**活动开始提醒**，开始前 1 小时巡检推送）：`NTWcrxkEctdbmKmwUO1KE1Lwr8--bUEUQPHyFHKu8cc`
   - 两个 ID 不能填反：兑换码页用 redeem 发起授权、日历页用 activity；服务端按同名键取值发送。
   - 云端值写在 `config` 集合 `_id: "global"` 文档，用点号路径 `$set` 写入，不影响同文档其他字段。
   - 云函数运行时读数据库，改模板 ID **无需重新部署云函数**；改前端 `config.js` 需重新编译小程序。
7. 后台「运营管理 → 兑换码 → 添加并推送提醒」的结果提示按状态如实区分（2026-12-11 修正）：
   - `total=0`：「当前没有订阅「上新提醒」的用户，本次未发送推送」——**属正常现象**，不是链路故障；
   - `reason` 含「未配置」：「订阅推送已跳过：未配置订阅消息模板」；
   - `fail>0`：「订阅推送发送失败 N 条」，并注明授权已过期/额度用完的人数；
   - `success>0`：「订阅推送成功 N 条」，附带失败数与订阅总人数。
   旧版把以上所有非成功情况一律写成「订阅推送已按配置降级」，会让运营误以为推送链路坏了，已移除。
   该改动在 `admin/ops-panel.js`（纯前端），**需重新发布线上后台静态文件才生效**。
   - 在 mp 后台核对模板字段与第 4 条一致（字段名/顺序不符会发送失败，仅记 `subscribe_push_log`）。
7. 发送侧统一用 `miniprogramState: 'formal'`：订阅消息只对**正式版**生效。
   体验版 / 开发版可正常拉起授权 UI，但真正收到推送需在正式版发布后、由用户在正式版内重新订阅。
   订阅消息为「一次性」授权，每授权一次仅可推送一条。

### 7.6 活动数据缓存策略（前端）

- 缓存位置：storage key `activity_cache`（utils/storage.js）
- 有效期：10 分钟（ACTIVITY_TTL）
- 刷新策略：进入页面时缓存新鲜则直接渲染（不调云函数）；过期则先展示旧数据同时后台拉新；
  月历面板右下角「刷新」按钮强制清缓存重新拉取
