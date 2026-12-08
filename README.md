# 归环攻略组小程序

> 二次元粉丝非盈利游戏攻略工具 | uni-app Vue3 + 微信云开发 CloudBase
> 兼容微信小程序、QQ小程序双端 | 核心功能：Canvas分层切片互动游戏地图

## 项目简介

《归环》攻略组小程序，为玩家提供移动端互动打卡地图、角色图鉴、攻略文章、Wiki百科等功能。视觉采用液态玻璃+暗郁清冷破碎风格，全程深色体系。

## 技术栈

- **前端**：uni-app Vue3
- **后端**：微信云开发 CloudBase（云函数+云数据库+云存储+CDN）
- **地图**：Canvas 2d + tippecanoe瓦片切片（z0-z6，WebP/PNG双格式）
- **海报**：Node.js 16+ 服务端 canvas-wasm 合成
- **双端**：微信小程序 + QQ小程序

## 快速开始

### 1. 环境准备
- HBuilderX（最新版）
- 微信开发者工具
- 微信云开发环境（开通后复制Environment ID）

### 2. 导入项目
1. HBuilderX → 文件 → 打开目录 → 选择本项目根目录
2. 修改 `config.js` 中的 `CLOUD_ENV_ID` 为你的云开发环境ID
3. 修改 `manifest.json` 中的微信appid为你的小程序appid

### 3. 初始化云开发
1. 在微信开发者工具中打开项目
2. 设置 → 安全 → 开启「不校验合法域名」
3. 云开发控制台 → 创建数据库集合（参照 `database/init.md`）
4. 插入 config 集合 global 文档（字段见 database/init.md）
5. 右键 cloudfunctions 下每个云函数 → 上传并部署（云端安装依赖）
6. 为 resource-alert 配置定时触发器（每日9点）
7. 为 poster 配置 wxacode.getUnlimited 权限

### 4. 运行调试
- HBuilderX → 运行 → 运行到小程序模拟器 → 微信开发者工具
- 地图打点后台：直接双击 `admin/marker-admin.html` 在浏览器打开

## 目录结构

```
归环攻略组小程序/
├── manifest.json              # 双端小程序配置
├── pages.json                 # 页面路由、tabBar
├── uni.scss                   # 全局液态玻璃样式
├── config.js                  # 全局常量配置
├── App.vue                    # 根组件
├── main.js                    # 入口
├── utils/                     # 工具类
│   ├── request.js             # 云开发初始化与请求封装
│   ├── cache.js               # 版本联动缓存
│   ├── canvas-map.js          # 地图瓦片/坐标转换/聚合/节流
│   ├── security.js            # 内容安全
│   ├── update.js              # 版本检测
│   ├── spoiler.js             # 剧透判断
│   ├── poster-param.js        # 海报参数
│   ├── version-switch.js      # 版本切换
│   ├── track.js               # 埋点上报
│   └── format.js              # 格式化工具
├── pages/                     # 页面
│   ├── index/                 # 首页Tab
│   ├── role/                  # 角色Tab + 详情
│   ├── guide/                 # 攻略Tab + 文章 + Canvas地图
│   ├── wiki/                  # WikiTab + 详情
│   ├── mine/                  # 我的
│   ├── pv/                    # PV专区
│   ├── feedback/              # 反馈
│   └── submit/                # 投稿
├── components/                # 公共组件（10个液态玻璃组件）
├── cloudfunctions/            # 11个云函数
│   ├── login/                 # 登录/配置/内容列表
│   ├── track/                 # 埋点
│   ├── collect-map/           # 地图收集
│   ├── favorite/              # 收藏点赞
│   ├── feedback/              # 反馈投稿
│   ├── content-sec/           # 内容安全
│   ├── marker-import/         # CSV导入点位
│   ├── user-delete/           # 注销删号
│   ├── gray-user/             # 灰度白名单
│   ├── resource-alert/        # 资源预警（定时）
│   └── poster/                # 海报合成
├── admin/                     # 打点静态后台
│   └── marker-admin.html
├── database/                  # 数据库初始化模板
│   └── init.md
├── docs/                      # 配套文档
│   ├── PRD终稿.md
│   ├── UI视觉规范.md
│   ├── 综合评审总结.md
│   ├── 01-开发排期表.md
│   ├── 02-上线提审自查清单.md
│   ├── 03-液态玻璃视觉验收清单.md
│   ├── 04-云开发与资源管理教程.md
│   ├── 05-tippecanoe瓦片切片教程.md
│   ├── 06-多机型兼容测试清单.md
│   └── 07-月度成本核算与数据归档.md
└── static/                    # 静态资源（tab图标等）
```

## 注意事项

1. **tabBar图标**：需自行准备 `static/tab/` 下的8个tab图标（home/role/guide/wiki各2张）
2. **CDN配置**：瓦片和图片资源需上传至你的CDN，修改config.js中TILE_CDN_DOMAIN
3. **海报云函数**：推荐使用canvas-wasm，部署前在云函数环境验证
4. **版权合规**：非商用阶段需保留所有版权标注，商业化前必须取得厂商书面授权
5. **地图打点**：使用 admin/marker-admin.html 打点导出CSV，通过marker-import云函数导入

## 文档索引

| 文档 | 说明 |
|------|------|
| [PRD终稿](docs/PRD终稿.md) | 完整产品需求文档 |
| [UI视觉规范](docs/UI视觉规范.md) | 液态玻璃设计规范 |
| [综合评审总结](docs/综合评审总结.md) | 技术风险与落地优先级 |
| [开发排期表](docs/01-开发排期表.md) | 8周MVP排期 |
| [上线自查清单](docs/02-上线提审自查清单.md) | 提审前逐项检查 |
| [视觉验收清单](docs/03-液态玻璃视觉验收清单.md) | UI走查标准 |
| [云开发教程](docs/04-云开发与资源管理教程.md) | 开通/扩容/清理 |
| [瓦片切片教程](docs/05-tippecanoe瓦片切片教程.md) | tippecanoe完整流程 |
| [兼容测试清单](docs/06-多机型兼容测试清单.md) | 多真机测试项 |
| [成本核算](docs/07-月度成本核算与数据归档.md) | 月度预算与清理脚本 |

## 版权声明

素材版权归《归环》官方所有，本项目仅玩家交流非商用。
