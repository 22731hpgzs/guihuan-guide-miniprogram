// utils/config.js - 全局配置常量
var CONFIG = {
  CLOUD_ENV_ID: 'your-cloud-env-id',
  // 当前游戏阶段（一周目测试已结束，二测未开启）
  GAME_VERSION: '预约阶段',
  // 游戏名称
  GAME_NAME: '归环',
  GAME_NAME_EN: 'GUILUN',
  // 开发商
  DEVELOPER: '腾讯萨罗斯工作室',
  CDN_DOMAIN: 'https://cdn.guihuan-guide.com',
  TILE: {
    SIZE: 512,
    // 允许略微缩小到 1 倍以下：整张地图（0..512）需要能适配进手机屏幕宽度，
    // 否则固定 MIN_ZOOM=0 时世界最少 512px，仍宽于 375px 屏，点位会被裁掉。
    MIN_ZOOM: -0.5,
    MAX_ZOOM: 6,
    DEFAULT_ZOOM: 2,
    CLUSTER_THRESHOLD: 500
  },
  CACHE_EXPIRE: {
    BANNERS: 5 * 60 * 1000,
    NEWS: 10 * 60 * 1000,
    ARTICLES: 30 * 60 * 1000,
    CHARACTERS: 60 * 60 * 1000
  },
  // ICP 备案号（工信部审核通过日期：2026-08-28）
  ICP_NUMBER: '渝ICP备2026020251号',
  COPYRIGHT: '游戏开发中，攻略内容仅供参考，请以游戏实际内容为准\n本小程序由玩家开发维护，非官方出品，无任何盈利\n素材版权归《归环》官方所有\n渝ICP备2026020251号',
  PAGE_SIZE: 10,

  // ============================================================
  // 订阅消息模板ID（微信公众平台申请后填入，留空表示未启用该订阅能力）
  // 申请路径：mp.weixin.qq.com → 功能 → 订阅消息 → 选用模板
  // 对应服务端模板ID需同步配置到云数据库 config 集合的
  // subscribeTemplates 字段（{ redeem: '...', activity: '...' }），
  // 两者需保持一致：前端 tmplIds 发起授权，服务端 openapi 发送。
  // ============================================================
  SUBSCRIBE_TEMPLATES: {
    // 兑换码上新提醒（字段 thing1 标题 / thing2 奖励 / time3 时间）
    // 2026-12-11 已在 mp 后台选用模板，并与云数据库 config.subscribeTemplates.redeem 保持一致
    redeem: 'ICeWQBVdro7SPaNAojhCGlolRNslu_z-YoGdEOfN_Ic',
    // 活动开始提醒（开始前 1 小时巡检推送；字段 thing1 活动名 / time2 开始时间 / thing3 提示语）
    activity: 'NTWcrxkEctdbmKmwUO1KE1Lwr8--bUEUQPHyFHKu8cc'
  },

  // ============================================================
  // 首页「颂灵者情报」板块 · 手动替换配置
  // 需要临时更换板块标题或下方主视觉大图时，只需修改本配置并重新编译，
  // 无需改动任何页面代码。改完点开发者工具「编译」即可生效。
  //
  // 【换标题】直接改 title / subtitle 的文字即可。
  // 【换大图】把新图片放入 miniprogram/images/custom/ 目录
  //   （例如放入 miniprogram/images/custom/hero.jpg），
  //   然后把下方 heroCover 改成 '/images/custom/hero.jpg'。
  //   配置后首页与角色页的主视觉大图会固定使用该图。
  //   heroName / heroNameEn / heroDesc / heroElement / heroPosition / heroSpirit
  //   为配套的文案，留空 '' 表示沿用当前选中角色的信息。
  //   想恢复默认（跟随选中角色）时，把 heroCover 改回 '' 即可。
  // ============================================================
  HOME_SECTION: {
    title: '颂灵者情报',
    subtitle: '已公开角色',
    heroCover: '',
    heroName: '',
    heroNameEn: '',
    heroDesc: '',
    heroElement: '',
    heroPosition: '',
    heroSpirit: ''
  }
}

module.exports = CONFIG
