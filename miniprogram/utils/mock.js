// utils/mock.js - 归环官方真实数据
// 数据来源：归环WIKI（wiki.biligame.com/guihuan）、bilibili游戏中心、官方公开PV资料

// 大图已迁至云存储，包内不再保留副本；这里只存 fileID 前缀，避免重复长串
const CDN = 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/spirits-full/'

const MOCK = {
  // 首页展示角色（已公开颂灵者，游戏尚在预约阶段、无UP池概念）
  upPool: [
    {
      _id: 'pata',
      name: '帕塔',
      nameEn: 'PATA',
      rarity: 5,
      element: '岩',
      elementEn: 'Geo',
      faction: '金羊毛猎宝团',
      position: '破防核心',
      role: '辅助输出',
      weapon: '钥匙·工具',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/pata_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/pata_portrait.jpg',
      spiritName: '金羊毛',
      spiritEn: 'CHrysocorn',
      spiritCover: CDN + '金羊毛_full.jpg',
      desc: '金羊毛猎宝团团长，团中唯一的人类成员。穿梭于遗迹与荒原之间，追寻线索而非财宝本身。',
      quote: '我的名字是帕塔，鼎鼎大名的金羊毛猎团长就是本人啦！'
    },
    {
      _id: 'xiuyite',
      name: '修伊特',
      nameEn: 'SCHWITL',
      rarity: 5,
      element: '暗',
      elementEn: 'Dark',
      faction: '汐月派',
      position: '爆发输出',
      role: '单体刺杀',
      weapon: '长枪',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/xiuyite_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/xiuyite_portrait.jpg',
      spiritName: '翼狮',
      spiritEn: 'Gryphon',
      spiritCover: '/images/bg/empty-art.png',
      desc: '青年登顶政坛的参议员，"汐月派"核心人物。手腕凌厉、风格奢飒。',
      quote: '权力的游戏，只有赢家才有资格书写规则。'
    },
    {
      _id: 'ying',
      name: '潆',
      nameEn: 'EELEEN',
      rarity: 5,
      element: '水',
      elementEn: 'Hydro',
      faction: '侦查者',
      position: '侦查控场',
      role: '解谜辅助',
      weapon: '三叉戟',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/ying_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/ying_landscape.jpg',
      spiritName: '特里忒拉',
      spiritEn: 'Tritela',
      spiritCover: CDN + '初_full.jpg',
      desc: '胆小的水系颂灵者，极强的环境探测能力与多线战术推演能力。',
      quote: '我一直在做错事，一直在给别人添麻烦……'
    }
  ],

  // 全部颂灵者角色
  characters: [
    {
      _id: 'recursor_m',
      name: '归还者',
      nameEn: 'RECURSOR',
      rarity: 5,
      element: '光',
      elementEn: 'Light',
      faction: '时间之外',
      position: '主角输出',
      role: '破韧/治疗',
      weapon: '双刃',
      gender: '男',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/recursor_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/recursor_m_portrait.jpg',
      spiritName: '初',
      spiritEn: 'ORI',
      spiritCover: CDN + '初_full.jpg',
      desc: '忘记自己姓名和过往，苏醒于废墟遗迹的归还之人。与初缔结过契约，拥有打破时间界限的能力。',
      quote: '旅程中见到的光景、遇到的人们，那些诚挚的情感和希冀……便是我一次次启程的理由。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'recursor_f',
      name: '归还者',
      nameEn: 'RECURSOR',
      rarity: 5,
      element: '光',
      elementEn: 'Light',
      faction: '时间之外',
      position: '主角输出',
      role: '破韧/治疗',
      weapon: '双刃',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/recursor_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/recursor_f_portrait.jpg',
      spiritName: '初',
      spiritEn: 'ORI',
      spiritCover: CDN + '初_full.jpg',
      desc: '忘记自己姓名和过往，苏醒于废墟遗迹的归还之人。与初缔结过契约，拥有打破时间界限的能力。',
      quote: '旅程中见到的光景、遇到的人们，那些诚挚的情感和希冀……便是我一次次启程的理由。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'pata',
      name: '帕塔',
      nameEn: 'PATA',
      rarity: 5,
      element: '岩',
      elementEn: 'Geo',
      faction: '金羊毛猎宝团',
      position: '破防核心',
      role: '辅助输出',
      weapon: '钥匙·工具',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/pata_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/pata_portrait.jpg',
      spiritName: '金羊毛',
      spiritEn: 'CHrysocorn',
      spiritCover: CDN + '金羊毛_full.jpg',
      desc: '金羊毛猎宝团现任团长，团队中唯一的人类成员。常年穿梭于遗迹与荒原之间，行动目的并非攫取财宝，而是验证失落文明的坐标线索。',
      quote: '怎么，跟着本团长走你不服气？本团长可是全洛伦最专业的寻宝专家！',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'enlorre',
      name: '恩洛尔',
      nameEn: 'ENLORRE',
      rarity: 5,
      element: '暗',
      elementEn: 'Dark',
      faction: '洛伦城邦',
      position: '机动输出',
      role: '刺客控场',
      weapon: '双剑',
      gender: '男',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/enlorre_portrait.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/enlorre_portrait.jpg',
      spiritName: '影犬',
      spiritEn: 'Umbra Hound',
      spiritCover: CDN + '影犬_full.jpg',
      desc: '摄政王独子，主动放弃继承权，以极年轻之龄就任首席监察官。行事果决、秉公执法，无个人倾向性。',
      quote: '法度之下，无有例外。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'lulua',
      name: '露露娅',
      nameEn: 'LULUA',
      rarity: 5,
      element: '暗',
      elementEn: 'Dark',
      faction: '流浪玩偶师',
      position: '辅助控场',
      role: '续航输出',
      weapon: '剪刀·人偶',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/lulua_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/lulua_portrait.jpg',
      spiritName: '怪诞',
      spiritEn: 'WHIMGRIN',
      spiritCover: '/images/bg/empty-art.png',
      desc: '游历各地的玩偶匠人，擅长以异常材料制作拟态生命体。社交主动性强，常以玩偶为媒介展开对话。',
      quote: '来看看我做的玩偶吧，它们融合了各地民间志怪传说，可是有灵魂的哦~',
      // skills 已归档：原为AI生成的技能数据（含虚构数值如180%伤害、35%减速等），避免误导用户
      skills: []
    },
    {
      _id: 'qiqiu',
      name: '秋秋',
      nameEn: 'CHUCHU',
      rarity: 5,
      element: '冰',
      elementEn: 'Cryo',
      faction: '吸血鬼',
      position: '瘫痪输出',
      role: '寒蚀压制',
      weapon: '镰刀',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/qiqiu_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/qiqiu_landscape.jpg',
      spiritName: '双子真祖',
      spiritEn: 'Twin Progenitors',
      spiritCover: '/images/bg/empty-art.png',
      desc: '存活千年的吸血鬼个体，外貌呈现幼龄少女形态，在古卷记载中长期被列为异端目标。性格沉静但富有观察力。',
      quote: '……你不怕我吗？我已经活了很久很久了。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'xiuyite',
      name: '修伊特',
      nameEn: 'SCHWITL',
      rarity: 5,
      element: '暗',
      elementEn: 'Dark',
      faction: '汐月派',
      position: '爆发输出',
      role: '单体刺杀',
      weapon: '长枪',
      gender: '男',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/xiuyite_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/xiuyite_portrait.jpg',
      spiritName: '翼狮',
      spiritEn: 'Gryphon',
      spiritCover: '/images/bg/empty-art.png',
      desc: '显赫家族出身，青年登顶政坛的参议员，"汐月派"核心人物。手腕凌厉、风格奢飒。',
      quote: '权力的游戏，只有赢家才有资格书写规则。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'ying',
      name: '潆',
      nameEn: 'EELEEN',
      rarity: 5,
      element: '水',
      elementEn: 'Hydro',
      faction: '侦查者',
      position: '侦查控场',
      role: '解谜辅助',
      weapon: '三叉戟',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/ying_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/ying_landscape.jpg',
      spiritName: '特里忒拉',
      spiritEn: 'Tritela',
      spiritCover: '/images/bg/empty-art.png',
      desc: '隶属于水系阵营的颂灵者，性格整体比较胆小，但拥有极强的环境探测能力与多线战术推演能力。',
      quote: '我一直在做错事，一直在给别人添麻烦，所以我只能一直道歉……',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    },
    {
      _id: 'annata',
      name: '安娜塔',
      nameEn: 'ANNATA',
      rarity: 5,
      element: '冰',
      elementEn: 'Cryo',
      faction: '皇家学会',
      position: '法系输出',
      role: '领域控场',
      weapon: '法杖',
      gender: '女',
      cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/landscape/annata_landscape.jpg',
      portrait: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/characters/portrait/annata_portrait.jpg',
      spiritName: '莫伊莱',
      spiritEn: 'MOIRA',
      spiritCover: CDN + '莫伊莱_full.jpg',
      desc: '皇家学会学生、众灵院见习文书官，天才少女。契约使灵莫伊莱为理性法则的主宰、命运编织者。',
      quote: '法则是不可违背的。',
      // skills 已归档：原为AI生成的技能数据（含虚构数值），避免误导用户
      skills: []
    }
  ],

  // 使灵图鉴
  spirits: [
    { _id: 'ori', name: '初', nameEn: 'ORI', element: '光', character: '归还者', cover: '/images/bg/empty-art.png', portrait: CDN + '初_full.jpg', desc: '失去大部分记忆的神秘少女使灵，与归还者之间有着奇妙的默契。拥有破韧与治疗两种流派方向。' },
    { _id: 'chrysocorn', name: '金羊毛', nameEn: 'CHrysocorn', element: '岩', character: '帕塔', cover: '/images/bg/empty-art.png', portrait: CDN + '金羊毛_full.jpg', desc: '上古使灵，猎宝团副团长。头顶纯金巨角，具备地形固化与重力锚定双重特性。' },
    { _id: 'moira', name: '莫伊莱', nameEn: 'MOIRA', element: '暗', character: '安娜塔', cover: CDN + '莫伊莱_full.jpg', portrait: CDN + '莫伊莱_full.jpg', desc: '理性法则的主宰，命运编织者。涵盖领域、附灵、冻结三种战术定位。' },
    { _id: 'twin', name: '双子真祖', nameEn: 'Twin Progenitors', element: '冰', character: '秋秋', cover: '/images/bg/empty-art.png', portrait: '/images/bg/empty-art.png', desc: '克莱尔德与卡塔琳娜，双生吸血鬼始祖。可同步释放双线寒蚀效果，对瘫痪敌人造成倍率压制。' },
    { _id: 'whimgrin', name: '怪诞', nameEn: 'WHIMGRIN', element: '暗', character: '露露娅', cover: '/images/bg/empty-art.png', portrait: '/images/bg/empty-art.png', desc: '身着宽檐帽装束，双目常年隐于阴影之中，沉默寡言但行动与露露娅高度同步。侧重共鸣与灵力充能。' },
    { _id: 'umbra', name: '影犬', nameEn: 'Umbra Hound', element: '暗', character: '恩洛尔', cover: '/images/bg/empty-art.png', portrait: CDN + '影犬_full.jpg', desc: '王室专属使灵，具备隐匿追踪与瞬击压制能力，象征隐秘而精准的秩序执行者。' },
    { _id: 'lion', name: '翼狮', nameEn: 'Gryphon', element: '暗', character: '修伊特', cover: '/images/bg/empty-art.png', portrait: '/images/bg/empty-art.png', desc: '象征野心的使灵，唯通过严苛试炼者可驭。以连击层数叠加驱动终结技。' },
    { _id: 'tritela', name: '特里忒拉', nameEn: 'Tritela', element: '冰', character: '潆', cover: '/images/bg/empty-art.png', portrait: '/images/bg/empty-art.png', desc: '半透明水母形态使灵，性格沉静内敛。兼具高频冻结控场与高精度机关解谜能力。' }
  ],

  // Banner轮播
  banners: [
    {
      _id: 'b1',
      image: '/images/bg/empty-art.png',
      title: '帕塔角色PV：金色梦乡',
      subtitle: '金羊毛猎宝团团长登场',
      link: '/packageA/pages/role-detail/index?id=pata'
    },
    {
      _id: 'b2',
      image: '/images/bg/empty-art.png',
      title: '恩洛尔：法度之下',
      subtitle: '洛伦首席监察官',
      link: '/packageA/pages/role-detail/index?id=enlorre'
    },
    {
      _id: 'b3',
      image: '/images/bg/empty-art.png',
      title: '潆 & 特里忒拉',
      subtitle: '颂灵映像07期',
      link: '/packageA/pages/role-detail/index?id=ying'
    }
  ],

  // 游戏资讯（已根据用户要求移除 —— 改为可空，由调用方按需加载）

  // 攻略文章（已下线 —— 攻略功能整体移除；如需恢复请回填文章数据并恢复 app.json 中的攻略页注册）
  articles: [],

  // PV列表（官方已公开视频，来源：归环官方B站）
  pvs: [
    { _id: 'v1', title: '《归环》先导预告', subtitle: '这里既是终点，也是起点', type: '概念PV', publishTime: new Date('2025-06-08').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_01.jpg', url: 'https://b23.tv/4DgIzNq' },
    { _id: 'v2', title: '《归环》首曝PV&实机演示', subtitle: '不论多少次，我都会陪你改写世界', type: '实机演示', publishTime: new Date('2025-06-08').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_02.jpg', url: 'https://b23.tv/MonRvGL' },
    { _id: 'v3', title: '《归环》BW2025回顾', subtitle: '愿时间循环，回到和你相见的第一天', type: '活动回顾', publishTime: new Date('2025-07-12').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_03.jpg', url: 'https://b23.tv/gDgOKc2' },
    { _id: 'v4', title: '《归环》「一周目测试」招募实机PV', subtitle: '', type: '实机演示', publishTime: new Date('2026-03-30').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_04.jpg', url: 'https://b23.tv/OSql2Km' },
    { _id: 'v5', title: '《归环》概念片预告', subtitle: '', type: '概念PV', publishTime: new Date('2025-08-15').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_05.jpg', url: 'https://b23.tv/FBu5Hzo' },
    { _id: 'v6', title: '《归环》概念片：回响', subtitle: '', type: '概念PV', publishTime: new Date('2025-09-20').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_06.jpg', url: 'https://b23.tv/cwDDkfK' },
    { _id: 'v7', title: '《归环》过场动画：书海游梦', subtitle: '', type: '动画短片', publishTime: new Date('2026-04-10').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_07.jpg', url: 'https://b23.tv/chmRmSq' },
    { _id: 'v8', title: '《归环》帕塔角色PV：金色梦乡', subtitle: '', type: '角色PV', publishTime: new Date('2026-07-08').getTime(), cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_08.jpg', url: 'https://b23.tv/SvrI4qM' }
  ],

  // 官方壁纸（来源：归环官方公开物料）
  wallpapers: [
    { _id: 'w1', title: '《归环》先导预告', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_01.jpg' },
    { _id: 'w2', title: '《归环》首曝PV&实机演示', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_02.jpg' },
    { _id: 'w3', title: '《归环》BW2025回顾', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_03.jpg' },
    { _id: 'w4', title: '《归环》「一周目测试」招募实机PV', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_04.jpg' },
    { _id: 'w5', title: '《归环》概念片预告', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_05.jpg' },
    { _id: 'w6', title: '《归环》概念片：回响', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_06.jpg' },
    { _id: 'w7', title: '《归环》过场动画：书海游梦', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_07.jpg' },
    { _id: 'w8', title: '《归环》帕塔角色PV：金色梦乡', source: '归环官方', cover: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/images/pv/pv_08.jpg' }
  ],

  // Wiki分类
  wikiCategories: [
    { key: 'character', name: '角色', icon: '◈', desc: '颂灵者与使灵图鉴', color: '#6951FF' },
    { key: 'spirit', name: '使灵', icon: '✧', desc: '契约使灵图鉴', color: '#5A6CD6' },
    { key: 'item', name: '物品', icon: '📦', desc: '道具、材料、消耗品', color: '#4CAF50' },
    { key: 'enemy', name: '敌人', icon: '⚔️', desc: '蚀化兽与Boss图鉴', color: '#FF6B6B' },
    { key: 'system', name: '系统', icon: '⚙️', desc: '战斗、养成、循环机制', color: '#FFD700' }
  ],

  // 地图区域（已归档 —— 待后续评估接入官方地图数据后恢复）
  // 归档原因：当前地图数据为测试占位，为避免用户误用，暂时下线地图内容
  regions: [
    { _id: 'r_archived', name: '地图维护中 · 敬请期待', regionId: 'archived', version: '整理中', worldSize: 512, tiles: [] }
  ],

  layers: [],

  markers: [],

  // 游戏基础信息
  // 官方热点资讯（真实公开信息，来源：归环官方/官方PV）
  // 首条为置顶招募公告（非盈利组织），QQ群：1106443778
  hotNews: [
    {
      _id: 'n0_recruit',
      title: '情报与攻略内容组招募成员',
      tag: '招募公告',
      source: '归环攻略组',
      date: '2026.08.19',
      cover: '/images/logo/logo.png',
      summary: '本攻略组（非盈利组织）现招募情报与攻略内容组成员，欢迎热爱《归环》的你加入！QQ群：1106443778',
      target: 'toast',
      targetId: ''
    },
    {
      _id: 'n1',
      title: '帕塔角色PV「金色梦乡」正式公开',
      tag: '官方PV',
      source: '归环官方',
      date: '2026.07.08',
      cover: '/images/bg/empty-art.png',
      summary: '金羊毛猎宝团团长帕塔的角色展示PV上线，遗迹探索与使灵契约的实机演出。',
      target: 'pv',
      targetId: 'v8'
    },
    {
      _id: 'n2',
      title: '《归环》全平台预约正式开启',
      tag: '官方公告',
      source: '归环官方',
      date: '2026.07.08',
      cover: '/images/bg/empty-art.png',
      summary: 'PC / Android / iOS 全平台预约进行中，更多情报即将陆续公开。',
      target: 'toast',
      targetId: ''
    },
    {
      _id: 'n3',
      title: '一周目测试圆满结束',
      tag: '测试回顾',
      source: '归环官方',
      date: '2026.05.01',
      cover: '/images/bg/empty-art.png',
      summary: '42天时间循环体验圆满收官，感谢每一位颂灵者的参与与反馈。',
      target: 'toast',
      targetId: ''
    },
    {
      _id: 'n4',
      title: '《归环》先导预告：跃入时间之环',
      tag: '概念PV',
      source: '归环官方',
      date: '2025.06.08',
      cover: '/images/bg/empty-art.png',
      summary: '首曝概念预告，时间循环、命运骰子与亚达尔大陆的冒险由此展开。',
      target: 'pv',
      targetId: 'v1'
    },
    // ===== 真实官方动态（2026-08-24 从官方微博/QQ频道自动抓取烘焙，云端 news 集合有数据时优先云端）=====
    {
      _id: 'ofc_1',
      title: '亚达尔大陆正式进入大飞行时代🚀',
      tag: '官方动态',
      source: '官方微博',
      date: '2026.08.21',
      cover: '/images/logo/logo.png',
      summary: '官方微博：亚达尔大陆正式进入大飞行时代，飞行实机演示 BGM 来自追风阿吴。',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5334412040343548.html'
    },
    {
      _id: 'ofc_2',
      title: '《归环》× RED LAND2026 登岛确认',
      tag: '官方动态',
      source: '官方微博',
      date: '2026.08.20',
      cover: '/images/logo/logo.png',
      summary: '官方确认参展 RED LAND2026，登岛通知已送达，更多现场情报敬请期待。',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5333959048692193.html'
    },
    {
      _id: 'ofc_3',
      title: '《环来》！这是《归环》，不是《x环》',
      tag: '官方动态',
      source: '官方微博',
      date: '2026.08.19',
      cover: '/images/logo/logo.png',
      summary: '官方微博整活：这是《归环》🔁，不是《x环》❌，不是五环🚦，更不是南f聚能环🔋。',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5333687257535056.html'
    },
    {
      _id: 'ofc_4',
      title: '【有奖活动】归环浓度大挑战｜猜猜我是谁！',
      tag: '有奖活动',
      source: '官方动态',
      date: '2026.08.07',
      cover: '/images/logo/logo.png',
      summary: '归环真爱浓度检测挑战开启：5张角色立绘疯狂打码，只留一点点"蛛丝马迹"，猜猜TA是谁？',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5329338602884633.html'
    },
    {
      _id: 'ofc_5',
      title: '锁屏入侵计划04期丨《归环》最新壁纸',
      tag: '官方动态',
      source: '官方微博',
      date: '2026.08.02',
      cover: '/images/logo/logo.png',
      summary: '环宝会一直一直盯着你……直到你换上《归环》最新壁纸！',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5327526663820397.html'
    },
    {
      _id: 'ofc_6',
      title: '《归环》在ChinaJoy好游快爆展台等你！',
      tag: '活动',
      source: '官方微博',
      date: '2026.07.30',
      cover: '/images/logo/logo.png',
      summary: '快艾特那个每次掷骰子都"大失败"的朋友，带Ta去ChinaJoy好游快爆展台！',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5326348902998115.html'
    },
    {
      _id: 'ofc_7',
      title: '夏日许愿池抽奖正式开启，全部解锁！',
      tag: '活动',
      source: '官方微博',
      date: '2026.07.27',
      cover: '/images/logo/logo.png',
      summary: '感谢归还者们的热情参与——许愿池惊喜彩蛋、周边好礼全部解锁，抽奖正式开启！',
      target: 'copy',
      targetId: '',
      officialUrl: 'https://sina.cn/news/detail/5325261739395446.html'
    }
  ],

  // ===== 真实官方活动快照（2026-08-24 烘焙；云端 activities 集合有数据时优先云端）=====
  // 时间为毫秒时间戳；活动日历与首页横幅在云端无数据时以此兜底展示
  activities: [
    {
      _id: 'act_cj_2026',
      title: '《归环》参展 ChinaJoy 好游快爆展台',
      startTime: 1785340800000,
      endTime: 1785772799000,
      desc: '官方参展 ChinaJoy 2026 好游快爆展台，现场试玩与周边发放。',
      status: 'published'
    },
    {
      _id: 'act_wish_2026',
      title: '《归环》夏日许愿池活动',
      startTime: 1784822400000,
      endTime: 1786031999000,
      desc: '夏日许愿池：惊喜彩蛋、周边好礼解锁与抽奖，8月6日彩蛋全部解锁。',
      status: 'published'
    },
    {
      _id: 'act_recruit_2026',
      title: '《归环》「一周目测试」招募开启',
      startTime: 1774800000000,
      endTime: 1776182399000,
      desc: '一周目测试玩家招募（2026.03.30 - 04.14），来源 BWiki 官方公告。',
      status: 'published'
    }
  ],

  // ===== 三、战斗养成工具 =====
  // 收录原则（硬性约束）：
  //  1. 仅收录官方明确公布的信息，每条数据必须填写 source 字段标注来源出处；
  //  2. 未经官方确认的信息一律不得收录，对应数组保持为空；
  //  3. 以下为功能框架，具体数据由攻略组后续自行填充。
  combatTools: {
    // 流派体系（官方已公布的战斗养成规则：三人小队、三流派互补）
    schools: [
      { key: 'assault', name: '强攻', role: '主输出', desc: '队伍核心输出位，承担主要伤害职责', source: '官方战斗体系说明' },
      { key: 'pursuit', name: '追击', role: '连携输出', desc: '衔接队友攻击节奏，追加连携伤害', source: '官方战斗体系说明' },
      { key: 'heal', name: '灵愈', role: '治疗续航', desc: '负责治疗与队伍续航，保障循环作战', source: '官方战斗体系说明' }
    ],

    // 万相卡装备规则（官方已公布：单角色限装 6 张；分属性类与效果类）
    cardRule: { maxPerChar: 6, types: [
      { key: 'attr', name: '属性类' },
      { key: 'effect', name: '效果类' }
    ], source: '官方万相卡系统说明' },

    // 1) 角色与使灵资料库 —— 待填充（须官方确认）
    // 字段结构：{ _id, name, icon, spiritName, spiritIcon,
    //   school: 'assault|pursuit|heal'（官方明确流派定位）,
    //   positions: [{ school, position, via: '天赋|万相卡|天赋+万相卡', source }]
    //     —— 官方设定"同一角色可通过天赋+万相卡切换定位"，positions 用于展示切换前后定位差异对比，
    //     UI 会自动渲染"默认定位 vs 可切换定位"对照卡；
    //   desc: 基础设定, background: 背景信息,
    //   cardIds: ['卡 _id', ...]（联动 → 万相卡图鉴，双向）,
    //   talentRouteIds: ['天赋分支 _id', ...]（联动 → 时之树，双向）,
    //   source: 来源出处（必填） }
    combatCharacters: [],

    // 2) 队伍流派搭配参考 —— 待填充（须官方确认）
    // 字段结构：{ _id, name, formation: '标准三人框架',
    //   slots: [{ school: 'assault|pursuit|heal', role, memberName 或 null, source }],
    //   note: 搭配说明, source: 来源出处（必填） }
    teamComps: [],

    // 3) 万相卡图鉴 —— 待填充（须官方确认）
    // 字段结构：{ _id, name, icon, rarity: 3|4|5,
    //   type: 'attr|effect'（属性类/效果类，官方分类）,
    //   effect: 效果描述, equipRule: '单角色限装6张',
    //   schoolRole: '流派切换作用说明',
    //   schools: ['assault', ...]（适配流派，供筛选）,
    //   characters: [{ id: '角色 _id', name: '角色名' }]（联动 → 角色资料库，双向）,
    //   source: 来源出处（必填） }
    combatCards: [],

    // 4) 时之树天赋 —— 待填充（须官方确认）
    // 字段结构：{ _id, name, schoolKey: 'assault|pursuit|heal', school: '流派名称',
    //   nodes: [{ level: 等级, name, effect, require: '前置解锁条件', source }],
    //   characters: [{ id: '角色 _id', name: '角色名' }]（联动 → 角色资料库，双向）,
    //   source: 来源出处（必填） }
    talentTree: []
  },

  gameInfo: {
    name: '归环',
    nameEn: 'GUILUN',
    slogan: '跃入时间之环',
    developer: '腾讯萨罗斯工作室（SAROASIS）',
    engine: 'Unity',
    platform: 'PC / Android / iOS',
    platforms: 'PC / Android / iOS',
    rating: '16+',
    genre: '时间循环开放世界RPG',
    version: '一周目测试（已结束）',
    versionNumber: '国新出审〔2025〕1748号',
    website: 'https://guihuan.cn',
    cycleDays: 42,
    testDate: '2026年4月28日 - 5月1日',
    copyright: '素材版权归《归环》官方所有，仅玩家交流非商用',
    features: [
      { title: '42天时间循环', desc: '世界每42天强制重置，角色成长保留，世界状态归零，合理规划每个循环目标' },
      { title: '人灵协同战斗', desc: '颂灵者与契约使灵并肩作战，使灵满能量后召唤触发人灵协战状态' },
      { title: '流派BD系统', desc: '每个使灵4张流派卡选2装备，组合触发联动增益，同一角色可承担不同定位' },
      { title: '命运骰子', desc: '关键剧情节点掷骰决定走向，不同点数导向不同角色命运' },
      { title: '三人实时轮换', desc: '战斗中实时切换三位角色，切换有独立登场/退场技能' },
      { title: '开放世界探索', desc: '滑翔翼、钩锁、时间能力多维度探索亚达尔大陆' }
    ],
    timeline: [
      { date: '2025.06.08', event: '《归环》首曝，发布先导预告' },
      { date: '2025.09.24', event: '获得版号（国新出审〔2025〕1748号）' },
      { date: '2026.03.30', event: '一周目测试招募开启' },
      { date: '2026.04.28', event: 'PC端一周目删档测试开启' },
      { date: '2026.05.01', event: '一周目测试结束' },
      { date: '2026.07.08', event: '帕塔角色PV「金色梦乡」发布，全平台预约开启' }
    ]
  }
}

module.exports = MOCK
