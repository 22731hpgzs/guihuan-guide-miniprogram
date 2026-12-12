# v3 像素级校准：归环风格 UI 设计规范

## 兑换码聚合页与活动日历（新功能两批）

> 复用既有基础设施：feedback 云函数多 action 模式、resource-alert 定时触发器、  
> status-view 三态组件、storage.js 本地缓存、config 集合管理员鉴权（isAdmin）。主体架构零改动。

### 第一批：兑换码聚合页（packageA/pages/redeem）

- **数据层**：新集合 `redeem_codes`（code/source/reward/expireTime/status 软删除）
- **feedback 云函数新增 action**：`getRedeemCodes`（公开，倒序+服务端 expired 标注）、  
  `addRedeemCode` / `removeRedeemCode`（isAdmin 校验，非管理员返回 403）、`checkAdmin`（前端管理入口显隐）
- **页面**：列表按时间倒序、自动标注「有效/已过期」（服务端+本地时间双保险）、一键复制码值、  
  管理员内嵌新增表单（码值/奖励/来源/过期时间）与删除按钮（二次确认）
- **订阅推送**：新码上线 → `cloud.openapi.subscribeMessage.send` 推给 `subscribe_users` 中已授权用户；  
  降级链完整——未配置模板跳过并写 `subscribe_push_log`、单用户 43101 标记 expired 继续、  
  整体异常不影响新增结果
- **前端授权**：页头「上新提醒」按钮 → `wx.requestSubscribeMessage` → 结果上报 `saveSubscribeAuth`

### 第二批：活动日历（packageA/pages/calendar）

- **数据层**：新集合 `activities`（title/startTime/endTime/desc/notifiedBeforeStart）
- **feedback 云函数新增 action**：`getActivities`（公开）、`addActivity` / `updateActivity` /  
  `removeActivity`（isAdmin；改 startTime 自动重置提醒标记）
- **页面**：月历视图（周一为首列、今日高亮、活动圆点按进行中/未开始着色、月份切换/回到今天）、  
  活动卡片三态（未开始/进行中/已结束）+ 倒计时（30 秒定时重算，onHide/onUnload 清理定时器）
- **resource-alert 巡检**：config.json 新增 `activityRemindCheck` 触发器（每 30 分钟），  
  巡检「开始前 1 小时内 + 未提醒」的活动推送订阅消息，处理后标记 `notifiedBeforeStart=true`  
  （无论推送成败绝不重复推送）；结果写 `alert_log`（kind='activity_remind'）
- **缓存策略**：storage.js `activity_cache`，TTL 10 分钟——新鲜直接渲染不调云函数、  
  过期先展示旧数据再后台拉新、面板「刷新」按钮强制清缓存重拉

### 入口

- 首页工具宫格新增「兑换码 ❖」「活动日历 ◷」两个入口
- 「我的」页功能列表同步新增两项

### 上线前配置清单（详见 database/init.md 第七章）

1. 云开发控制台建集合：redeem_codes / activities / subscribe_users / subscribe_push_log（+推荐索引）
2. （2026-12-11 已完成）小程序后台申请两个订阅消息模板，ID 同时填入 `utils/config.js SUBSCRIBE_TEMPLATES`  
   与 `config` 集合 `subscribeTemplates` 字段（保持一致）
3. 重新上传 feedback、resource-alert 云函数（后者需勾选「上传触发器」）
4. 管理员配置沿用 config.adminOpenidList；活动数据可先经 feedback 云函数 addActivity 添加

---

## BWiki 数据接入（wiki-sync 云函数）

### 方案

- **web-view 内嵌不可行**（业务域名需向 B 站服务器传验证文件）；采用**云函数代理抓取**：云函数服务端不受小程序域名白名单限制
- BWiki 为标准 MediaWiki，公开 `api.php` JSON 接口可用（已实测）
- 数据链路：`wiki-sync 云函数 → 抓取 BWiki 3 个页面 → 正则解析 → 按 name/title 定向更新现有集合`，小程序端读取逻辑（getHomeData/getSpirits/getNews）零改动

### 新增文件

- `cloudfunctions/wiki-sync/index.js`：action = `preview`（只解析不写库）/ `sync`（更新+可选新增）/ `status`（回查）
- `cloudfunctions/wiki-sync/package.json`：仅依赖 wx-server-sdk（HTTP 用 Node 内置 https，零额外依赖）
- `cloudfunctions/wiki-sync/test.js`：本地解析器验证（12 项断言全过，含"澎 "尾随空格、脏数据容错、PC/手机镜像去重、hashId 幂等等边界）

### 防错设计（"不要出现问题"）

1. 默认 `allowInsert=false`：只更新既有条目，绝不产生重复
2. 更新走字段白名单（rarity/element/spiritName/wikiUrl 等），不碰本地维护的 cover/desc/skills
3. 三模块独立 try/catch，单页抓取失败不影响其他模块与线上读取
4. 新增文档 \_id 由标题哈希生成，重复同步只更新不重复插入
5. 每次同步写 `wiki_sync_log` 留痕
6. CC BY-NC-SA 署名：同步数据带 source='BWiki归环WIKI'/wikiUrl 溯源字段

### 已验证的 BWiki 数据结构

-  颂灵者图鉴：`{{颂灵者卡片|名|属性=X|稀有度=N|使灵=Y}}` → 9 角色
- 使灵图鉴：`{{使灵卡片|名|属性=X|颂灵者=Y}}` → 9 使灵
-                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   首页：`{{板块|活动|名|时间|描述}}` + `{{板块|文章|分类|标题|描述}}` → 活动+公告

### 使用步骤

1. 开发者工具上传 wiki-sync 云函数（云端安装依赖）
2. 先调 `{action:'preview'}` 核对解析结果
3. 再调 `{action:'sync'}`（安全）或 `{action:'sync', allowInsert:true}`（含新增）
4. 详见 `database/init.md` 第六章

### 注意

- BWiki 与本地 mock 命名有差异（如 BWiki"澎/翼猊s 本地"潆/翼狮"），默认更新模式下互不影响
- 保持低频同步（建议每日 ≤1 次）

---

## 全局体验优化与数据迁移（任务 26-32）

### 完成内容

**任务26 · 卡片圆角/边框全局统一**

- `app.wxss` 的 `page` 选择器定义 CSS 变量：`--card-radius: 16rpx`、`--card-radius-sm: 12rpx`、`--card-radius-xs: 8rpx`、`--card-border: 1rpx solid #CFBD97`
- 全部页面 wxss 批量替换硬编码圆角/边框为 var() 引用（残留的 `999rpx` 胶囊与 `2-4rpx` 装饰元素为有意设计，不纳入卡片规范）

**任务27 · 点击/选中高亮全局统一**

- 新增全局类：`.hl-tap`（缩放+透明度按压反馈）、`.hl-tap-item`（列表项底色高亮）、`.hl-selected`（选中态描边+主色）
- 收敛 role 页 `.chip-press`、map 页 `.press-circle` 两处私有定义为全局 `.hl-tap`

**任务28 · 三种全局数据状态**

- 新建组件 `components/status-view`（loading 旋转圆环 / empty 插画+引导文案+引导按钮 / error 警示+重试按钮），触发 `retry`/`action` 事件
- `util.callCloud` 区分「云未初始化」（isNotInited，静默降级 mock）与「真实网络异常」（isNetworkError，展示重试态）
- 接入 7 个核心数据页：index、role、guide、wiki、packageA/article、role-detail、pv

**任务29 · 数据迁移至云开发**

- 新建云函数 `cloudfunctions/data-migrate`：`seed`（幂等）/ `seedForce`（覆盖）/ `status`（三集合对比）三种 action，自动建集合
- `database/characters.json`、`spirits.json`、`news.json`（NDJSON）供控制台导入，`database/init.md` 同步字段表
- `login` 云函数补齐 `getHomeData`/`getSpirits`/`getNews` action（修复 getHomeData 原先不存在恒返回 400 的问题）；wiki 页改读云端 getSpirits

**任务30 · 本地 Storage 缓存**

- 新建 `utils/storage.js`：筛选条件（getFilter/setFilter，role/guide 页进入自动恢复）、收藏增删查（mine 页可展开收藏列表，role-detail/article 详情页收藏按钮本地即时生效+云端异步同步）
  - 备注：「上次浏览角色」（setLastViewedChar / getLastViewedChar，首页「继续查看」卡片）功能已于后续迭代整体移除，storage.js 中附带一次性清理历史缓存 `last_viewed_char`

**任务31 · 图片缩略图机制**

- `util.getThumb/getHD`：thumb/hd 可选字段 + 主包压缩图（`/images/characters/landscape/`）→ 分包高清图（`/packageA/images/hd-landscape/`）目录约定映射
- 所有列表页 WXML 改用 `{{item.thumb || item.cover}}`，详情页 toHd 加载高清原图

**任务32 · 轮播懒加载**

- banner 组件 swiper 内 image 已带 `lazy-load`（全局唯一 swiper）；各列表页 image 同步补齐 lazy-load

### 关键决策

- 网络异常语义：仅「真实网络异常且本地无兜底」时展示 error 重试态，开发环境云未初始化仍静默降级，兼顾离线优先
- 数据迁移双通道：云函数一键迁移 + 控制台 NDJSON 导入，规避云函数无法 require 小程序端 mock.js 的限制
- getHomeData 移除 `isPublic: _.neq(false)` 过滤（迁移数据无该字段，`$ne` 不匹配缺失字段会导致空结果）

### 遗留事项

- combat/feedback/map 等次要页面暂未接入 status-view 三态（当前已覆盖 7 个核心数据页，可后续按需补充）

---

## v3 像素级校准（历史记录）

## 问题

用户反馈前两版"全都不像"官网。根因：当前会话模型无法读取图片内容，前两版色值全靠文字推断。

## 解决方案

放弃肉眼/推断，改用 **Python PIL 像素级分析** 175 张参考截图：

1. `analyze_colors.py` — 全局主色板（中位切分量化 + 面积权重）
2. `sample_regions.py` — 关键组件图区域平均色采样
3. `probe_buttons.py` — 按钮中线色带序列，判定渐变/描边/实心结构

## 客观结论（全部有像素证据）

- **官网核心渐变：靛蓝紫 `#6951FF` → 冰蓝 `#5AE6FF`**（采样自渐变条 \_056/\_085）
- **「查看更多」按钮**：深灰 `#424242` 底 + 白字 + 左端靛蓝渐变菱形 + 右端米金菱形 + 顶/底米金描边 `#CEBB95`
- **渐变胶囊按钮**：`#7D58FD → #3FAAF0 → #2B9FE0 → #0ECBE6`（靛蓝紫→蓝→冰蓝→青绿）
- **返回按钮**：深灰圆底 + 米金双环 `#CEBB95`/`#D4C29B` + 白箭头 + 靛蓝 `#8375FF`/冰蓝 `#75A2FF` 小点
- **金色双系**：亮金 `#E6D088`（装饰/文字）· 米金 `#CFBD97`（描边/双环）
- **品牌深蓝**：`#1D2B9B`（官网主视觉背景）
- **页面浅底**：`#F4F6FA`（偏冷白带蓝调，非米灰）
- 深色模块：`#1F2240`/`#101010` 底 + 靛蓝/冰蓝渐变线

## 输出文件

- `E:\小程序\归环攻略组小程序\.workbuddy\design-tokens.md`（v3，色值带采样来源）
- `E:\小程序\归环攻略组小程序\.workbuddy\design-system-preview.html`（v3 组件预览）
- `E:\小程序\归环攻略组小程序\.workbuddy\per_image_colors.txt`（134 张图主色明细，可复用）
- `E:\小程序\归环攻略组小程序\.workbuddy\scripts\*.py`（分析脚本，可复用）

## 遗留建议

当前会话模型不能直接看图，布局/字体/质感等需要"看"的维度只能靠采样数据推断。若要 1:1 复刻官网整体视觉，建议切换到支持多模态的模型后重新对照截图。
