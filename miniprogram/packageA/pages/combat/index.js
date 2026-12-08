// packageA/pages/combat/index.js - 三、战斗养成工具
// 收录原则：仅收录官方明确公布的信息（每条数据须有 source 来源标注），
// 未经官方确认的内容一律不收录；当前为功能框架，数据待填充。
var util = require('../../../utils/util.js')
var CONFIG = require('../../../utils/config.js')
var MOCK = require('../../../utils/mock.js')
var CT = MOCK.combatTools

// 流派映射，供标签着色与名称解析
var SCHOOL_MAP = {}
CT.schools.forEach(function (s) { SCHOOL_MAP[s.key] = s })

Page({
  data: {
    tabs: [
      { key: 'char', name: '角色使灵' },
      { key: 'team', name: '配队参考' },
      { key: 'card', name: '万相卡' },
      { key: 'talent', name: '时之树' }
    ],
    activeTab: 'char',
    keyword: '',
    // 流派筛选：''=全部
    schoolFilter: '',
    schools: CT.schools,
    cardRule: CT.cardRule,
    schoolMap: SCHOOL_MAP,
    // 各子模块列表（经搜索/筛选后的展示数据）
    charList: [],
    cardList: [],
    compList: [],
    talentList: [],
    // 联动筛选状态（万相卡按角色筛选）
    cardCharFilter: null,
    cardCharFilterName: '',
    copyright: CONFIG.COPYRIGHT
  },

  onLoad: function (options) {
    // 战斗养成工具暂时封禁（数据待填充），阻断直达链接/扫码进入
    wx.showToast({ title: '战斗养成工具整理中，暂未开放', icon: 'none', duration: 1500 })
    setTimeout(function () { util.safeBack() }, 1500)
    return
  },

  // ===== 返回 =====
  goBack: function () {
    util.safeBack()
  },

  // ===== Tab 切换（模块内子模块切换，双向联动的载体）=====
  switchTab: function (e) {
    var key = e.currentTarget.dataset.tab
    if (!key || key === this.data.activeTab) return
    this.setData({ activeTab: key })
    util.track('combat_tab', { tab: key })
  },

  switchTabByKey: function (key, extra) {
    this.setData(Object.assign({ activeTab: key }, extra || {}))
    this.applyFilters()
  },

  // ===== 搜索与流派筛选 =====
  onSearch: function (e) {
    this.setData({ keyword: e.detail.value })
    this.applyFilters()
  },

  clearSearch: function () {
    this.setData({ keyword: '' })
    this.applyFilters()
  },

  setSchool: function (e) {
    var key = e.currentTarget.dataset.key || ''
    this.setData({ schoolFilter: this.data.schoolFilter === key ? '' : key })
    this.applyFilters()
  },

  clearCardCharFilter: function () {
    this.setData({ cardCharFilter: null, cardCharFilterName: '' })
    this.applyFilters()
  },

  // ===== 统一过滤逻辑（关键词搜索 + 流派筛选 + 联动角色筛选）=====
  applyFilters: function () {
    var kw = (this.data.keyword || '').trim()
    var sf = this.data.schoolFilter
    var cf = this.data.cardCharFilter

    // 1) 角色与使灵：名称/使灵/设定/背景 关键词 + 流派定位筛选
    var charList = CT.combatCharacters.filter(function (c) {
      if (sf && c.school !== sf) return false
      if (!kw) return true
      return (c.name + (c.spiritName || '') + (c.desc || '') + (c.background || '')).indexOf(kw) >= 0
    })

    // 2) 万相卡：名称/效果/来源 关键词 + 适配流派筛选 + 按角色联动筛选
    var sfName = SCHOOL_MAP[sf] ? SCHOOL_MAP[sf].name : ''
    var cardList = CT.combatCards.filter(function (c) {
      if (cf && (c.characterIds || []).indexOf(cf) < 0) return false
      if (sf) {
        var inSchool = (c.schools || []).indexOf(sf) >= 0 || (c.schoolRole || '').indexOf(sfName) >= 0
        if (!inSchool) return false
      }
      if (!kw) return true
      return (c.name + (c.effect || '') + (c.schoolRole || '') + (c.source || '')).indexOf(kw) >= 0
    })

    // 3) 配队参考：名称/说明 关键词 + 流派筛选（任一槽位流派命中即可）
    var compList = CT.teamComps.filter(function (t) {
      if (sf && !(t.slots || []).some(function (s) { return s.school === sf })) return false
      if (!kw) return true
      return (t.name + (t.note || '')).indexOf(kw) >= 0
    })

    // 4) 时之树：分支名/流派方向/节点 关键词 + 流派筛选
    var talentList = CT.talentTree.filter(function (b) {
      if (sf && b.schoolKey !== sf && b.school !== sf && (!SCHOOL_MAP[sf] || b.school !== SCHOOL_MAP[sf].name)) return false
      if (!kw) return true
      var nodeText = (b.nodes || []).map(function (n) { return n.name + (n.effect || '') }).join('')
      return (b.name + (b.school || '') + nodeText).indexOf(kw) >= 0
    })

    this.setData({
      charList: charList,
      cardList: cardList,
      compList: compList,
      talentList: talentList
    })
  },

  // ===== 模块间双向联动 =====
  // 角色条目 → 适配万相卡（切到万相卡 Tab 并按该角色筛选）
  goCharCards: function (e) {
    var id = e.currentTarget.dataset.id
    var name = e.currentTarget.dataset.name
    this.switchTabByKey('card', { cardCharFilter: id, cardCharFilterName: name, keyword: '', schoolFilter: '' })
    util.track('combat_link', { from: 'char', to: 'card', id: id })
  },

  // 角色条目 → 天赋路线（切到时之树 Tab 并按该角色名搜索）
  goCharTalents: function (e) {
    var name = e.currentTarget.dataset.name
    this.switchTabByKey('talent', { keyword: name, schoolFilter: '' })
    util.track('combat_link', { from: 'char', to: 'talent', name: name })
  },

  // 万相卡条目 → 适配角色（切到角色使灵 Tab 并按角色名搜索）
  goCardChar: function (e) {
    var name = e.currentTarget.dataset.name
    this.switchTabByKey('char', { keyword: name, schoolFilter: '' })
    util.track('combat_link', { from: 'card', to: 'char', name: name })
  },

  // 时之树分支 → 对应角色（切到角色使灵 Tab 并按流派筛选）
  goTalentChar: function (e) {
    var school = e.currentTarget.dataset.school
    this.switchTabByKey('char', { schoolFilter: school, keyword: '' })
    util.track('combat_link', { from: 'talent', to: 'char', school: school })
  },

  // 配队槽位成员 → 角色使灵 Tab
  goCompChar: function (e) {
    var name = e.currentTarget.dataset.name
    if (!name) {
      wx.showToast({ title: '该槽位成员待官方确认后填充', icon: 'none' })
      return
    }
    this.switchTabByKey('char', { keyword: name, schoolFilter: '' })
    util.track('combat_link', { from: 'team', to: 'char', name: name })
  }
})
