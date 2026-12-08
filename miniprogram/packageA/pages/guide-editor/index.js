// packageA/pages/guide-editor/index.js - 深度攻略编辑页（管理员专用）
// 数据流：login.getCharacterDetail 读取 → 表单编辑 → feedback.saveGuide 白名单写回 characters.guide
// 权限：进入即 checkAdmin（config.adminOpenidList），非管理员仅显示提示；保存时服务端仍二次校验
// 填写约定：多行内容「每行一条」，条目内用「|」分隔字段；留空的模块保存后不在小程序显示
const util = require('../../../utils/util.js')
const MOCK = require('../../../utils/mock.js')

const SKILL_TYPES = [
  { key: 'basic', label: '普攻' },
  { key: 'active', label: '主动技能' },
  { key: 'passive', label: '被动机制' },
  { key: 'ultimate', label: '终结技' },
  { key: 'introLink', label: '入场连携' },
  { key: 'outroLink', label: '退场连携' },
  { key: 'break', label: '破韧特性' }
]
const RATING_LABELS = ['★ 边际提升', '★★ 数值显著', '★★★ 机制质变']

// 文本行 → 条目（去空行、去首尾空格）
function lines(text) {
  return String(text || '').split('\n').map(function (s) { return s.trim() }).filter(Boolean)
}
function cells(line) {
  return line.split('|').map(function (s) { return s.trim() })
}
function todayStr() {
  const d = new Date()
  const p = function (n) { return (n < 10 ? '0' : '') + n }
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}
function starsOf(rating) {
  const r = Math.min(3, Math.max(1, Number(rating) || 1))
  return new Array(r + 1).join('★')
}
let keySeq = 0
function emptySkill() {
  return {
    key: 'k' + (++keySeq),
    typeIndex: 1, type: 'active', typeLabel: '主动技能',
    name: '', brief: '', descText: '', mechText: '', levelsText: '', source: ''
  }
}
function emptyNodes() {
  const arr = []
  for (let i = 1; i <= 6; i++) arr.push({ layer: i, name: '', desc: '', rating: 1, stars: '★' })
  return arr
}

Page({
  data: {
    status: 'loading', // loading | ok | denied | error
    id: '',
    name: '',
    typeLabels: [],
    ratingLabels: RATING_LABELS,
    // ① 基础信息
    tagline: '',
    positionsText: '',
    // ② 技能（动态列表）
    skills: [],
    // ③ 环链（固定 6 层）
    chain: { nodes: emptyNodes(), summary: '', recommend: '' },
    // ④ 养成
    materialsText: '', totalText: '', talentsText: '',
    // ⑤ 配装
    weaponsText: '', slotsText: '', attrText: '', effectText: '', comboText: '',
    // ⑥ 配队
    coreText: '', compsText: '', altText: '',
    // ⑦ 图解图片（fileID 数组）
    images: [],
    saving: false
  },

  onLoad(options) {
    this.setData({
      typeLabels: SKILL_TYPES.map(function (t) { return t.label }),
      id: options.id || '',
      name: decodeURIComponent(options.name || '')
    })
    if (!this.data.id) {
      this.setData({ status: 'error' })
      return
    }
    this.init()
  },

  onRetry() { this.init() },

  init() {
    this.setData({ status: 'loading' })
    // 管理员检测（决定是否放行编辑；真正权限校验仍在保存时的服务端）
    util.callCloud('feedback', { action: 'checkAdmin' }).then(res => {
      if (!(res && res.code === 0 && res.data && res.data.isAdmin)) {
        this.setData({ status: 'denied' })
        return
      }
      this.loadGuide()
    }).catch(() => this.setData({ status: 'error' }))
  },

  // 读取角色云端攻略，回填表单（guide 为空时给空白模板）
  loadGuide() {
    util.callCloud('feedback', { action: 'getGuide', id: this.data.id }).then(res => {
      if (res && res.code === 0 && res.data && res.data.guide) {
        // 云端有攻略 → 回填云端 guide + 本地基础信息
        const local = MOCK.characters.find(c => c._id === this.data.id) || MOCK.upPool.find(c => c._id === this.data.id)
        const merged = Object.assign({}, local || {}, {
          guide: res.data.guide,
          tagline: res.data.tagline,
          positions: res.data.positions,
          images: res.data.images
        })
        this.fillForm(merged)
        this.setData({ status: 'ok' })
      } else {
        this.fillFromLocal()
      }
    }).catch(() => this.fillFromLocal())
  },

  // 云端无角色文档（wiki-sync 未同步）时用本地 MOCK 兜底，保证仍可编辑与保存
  // 保存时云函数会在 characters 集合自动创建该角色文档，无需预先同步
  fillFromLocal() {
    const local = MOCK.characters.find(c => c._id === this.data.id) || MOCK.upPool.find(c => c._id === this.data.id)
    if (local) {
      this.fillForm(local)
      this.setData({ status: 'ok' })
    } else {
      this.setData({ status: 'error' })
    }
  },

  fillForm(c) {
    const g = c.guide || {}
    const skills = (g.skills || []).map(function (s, i) {
      let ti = SKILL_TYPES.findIndex(function (t) { return t.key === s.type })
      if (ti < 0) ti = 1
      return {
        key: 'e' + i,
        typeIndex: ti,
        type: SKILL_TYPES[ti].key,
        typeLabel: SKILL_TYPES[ti].label,
        name: s.name || '',
        brief: s.brief || '',
        descText: (s.desc || []).join('\n'),
        mechText: (s.mechanics || []).map(function (m) { return (m.title || '') + '|' + (m.text || '') }).join('\n'),
        levelsText: (s.levels || []).map(function (l) { return (l.lv || '') + '|' + (l.text || '') }).join('\n'),
        source: s.source || ''
      }
    })
    const nodes = emptyNodes()
    ;((g.chain && g.chain.nodes) || []).forEach(function (n, i) {
      if (i > 5) return
      nodes[i] = {
        layer: i + 1,
        name: n.name || '',
        desc: n.desc || '',
        rating: Number(n.rating) || 1,
        stars: starsOf(n.rating)
      }
    })
    const matLines = function (arr) {
      return (arr || []).map(function (m) { return [m.name, m.count, m.source].join('|') }).join('\n')
    }
    this.setData({
      tagline: c.tagline || '',
      positionsText: (c.positions || []).map(function (p) { return [p.school, p.position, p.via].join('|') }).join('\n'),
      skills: skills.length ? skills : [emptySkill()],
      'chain.nodes': nodes,
      'chain.summary': (g.chain && g.chain.summary) || '',
      'chain.recommend': (g.chain && g.chain.recommend) || '',
      materialsText: matLines(g.materials && g.materials.breakthrough),
      totalText: matLines(g.materials && g.materials.total),
      talentsText: ((g.talents && g.talents.priority) || []).map(function (t) {
        return [t.nodeName, t.targetLv, t.reason].join('|')
      }).join('\n'),
      weaponsText: ((g.weapons && g.weapons.recommend) || []).map(function (w) {
        return [w.rank, w.name, w.reason].join('|')
      }).join('\n'),
      slotsText: ((g.cards && g.cards.slots) || []).map(function (s) {
        return [s.slot || '', s.type === 'effect' ? '效果' : '属性', s.cardName, s.reason].join('|')
      }).join('\n'),
      attrText: ((g.cards && g.cards.attrPriority) || []).join('\n'),
      effectText: ((g.cards && g.cards.effectPriority) || []).join('\n'),
      comboText: (g.cards && g.cards.combo) || '',
      coreText: (g.teams && g.teams.core) || '',
      compsText: ((g.teams && g.teams.comps) || []).map(function (t) {
        return [t.name, (t.members || []).join('/'), t.rotation || '', t.note || ''].join('|')
      }).join('\n'),
      altText: ((g.teams && g.teams.alternatives) || []).map(function (a) {
        return [a.replaceWho, a.useWho, a.reason].join('|')
      }).join('\n'),
      images: c.images || []
    })
  },

  // ===== 输入处理 =====
  onInput(e) {
    const field = e.currentTarget.dataset.field
    this.setData({ [field]: e.detail.value })
  },

  onSkillInput(e) {
    const idx = e.currentTarget.dataset.index
    const field = e.currentTarget.dataset.field
    this.setData({ ['skills[' + idx + '].' + field]: e.detail.value })
  },

  onSkillType(e) {
    const idx = e.currentTarget.dataset.index
    const ti = Number(e.detail.value)
    this.setData({
      ['skills[' + idx + '].typeIndex']: ti,
      ['skills[' + idx + '].type']: SKILL_TYPES[ti].key,
      ['skills[' + idx + '].typeLabel']: SKILL_TYPES[ti].label
    })
  },

  addSkill() {
    this.setData({ skills: this.data.skills.concat([emptySkill()]) })
  },

  removeSkill(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const skills = this.data.skills.slice()
    skills.splice(idx, 1)
    this.setData({ skills: skills.length ? skills : [emptySkill()] })
  },

  onChainInput(e) {
    const idx = e.currentTarget.dataset.index
    const field = e.currentTarget.dataset.field
    this.setData({ ['chain.nodes[' + idx + '].' + field]: e.detail.value })
  },

  onChainRating(e) {
    const idx = e.currentTarget.dataset.index
    const rating = Number(e.detail.value) + 1
    this.setData({
      ['chain.nodes[' + idx + '].rating']: rating,
      ['chain.nodes[' + idx + '].stars']: starsOf(rating)
    })
  },

  // ===== 图解图片（管理员相册选图 → 云存储，存 fileID） =====
  chooseImage() {
    const that = this
    wx.chooseMedia({
      count: 3,
      mediaType: ['image'],
      sourceType: ['album'],
      sizeType: ['compressed'],
      success(res) {
        const files = res.tempFiles || []
        if (files.length) that.uploadImages(files)
      }
    })
  },

  uploadImages(files) {
    const that = this
    const images = this.data.images.slice()
    let idx = 0
    let ok = 0
    wx.showLoading({ title: '上传中 0/' + files.length, mask: true })
    const next = function () {
      if (idx >= files.length) {
        wx.hideLoading()
        that.setData({ images: images })
        wx.showToast({ title: '已上传 ' + ok + ' 张', icon: 'none' })
        return
      }
      const f = files[idx]
      const m = f.tempFilePath.match(/\.(\w+)$/)
      const ext = m ? m[1] : 'jpg'
      const cloudPath = 'characters/' + that.data.id + '/img-' +
        Date.now() + '-' + Math.floor(Math.random() * 100000) + '.' + ext
      wx.cloud.uploadFile({
        cloudPath: cloudPath,
        filePath: f.tempFilePath,
        success(up) {
          images.push(up.fileID)
          ok++
        },
        fail() { /* 单张失败跳过，不影响其余 */ },
        complete() {
          idx++
          wx.showLoading({ title: '上传中 ' + idx + '/' + files.length, mask: true })
          next()
        }
      })
    }
    next()
  },

  removeImage(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const images = this.data.images.slice()
    images.splice(idx, 1)
    this.setData({ images: images })
  },

  // ===== 保存 =====
  save() {
    if (this.data.saving) return
    const guide = this.buildGuide()
    if (!guide) {
      wx.showModal({
        title: '内容为空',
        content: '所有模块均为空，保存将清空该角色的深度攻略（图解图片仍保留），确定继续吗？',
        success: (r) => { if (r.confirm) this.doSave({}) }
      })
      return
    }
    wx.showModal({
      title: '保存攻略',
      content: '保存后立即对全部用户生效，确定保存吗？',
      success: (r) => { if (r.confirm) this.doSave(guide) }
    })
  },

  // 表单文本 → guide 结构化对象；全空返回 null
  buildGuide() {
    const d = this.data
    const skills = d.skills.filter(function (s) { return (s.name || '').trim() }).map(function (s) {
      return {
        type: s.type,
        name: s.name.trim(),
        brief: (s.brief || '').trim(),
        desc: lines(s.descText),
        mechanics: lines(s.mechText).map(function (l) {
          const c = cells(l)
          return { title: c[0] || '', text: c.slice(1).join('|') }
        }).filter(function (m) { return m.title }),
        levels: lines(s.levelsText).map(function (l) {
          const c = cells(l)
          return { lv: c[0] || '', text: c.slice(1).join('|') }
        }).filter(function (x) { return x.lv }),
        source: (s.source || '').trim()
      }
    })
    const nodes = d.chain.nodes.filter(function (n) {
      return (n.name || '').trim() || (n.desc || '').trim()
    }).map(function (n) {
      return { layer: n.layer, name: (n.name || '').trim(), desc: (n.desc || '').trim(), rating: n.rating }
    })
    const chain = (nodes.length || d.chain.summary.trim() || d.chain.recommend.trim())
      ? { nodes: nodes, summary: d.chain.summary.trim(), recommend: d.chain.recommend.trim() } : null
    const matList = lines(d.materialsText).map(function (l) {
      const c = cells(l)
      return { name: c[0] || '', count: c[1] || '', source: c[2] || '' }
    }).filter(function (m) { return m.name })
    const totalList = lines(d.totalText).map(function (l) {
      const c = cells(l)
      return { name: c[0] || '', count: c[1] || '', source: c[2] || '' }
    }).filter(function (m) { return m.name })
    const materials = (matList.length || totalList.length)
      ? { breakthrough: matList, total: totalList } : null
    const talentsList = lines(d.talentsText).map(function (l) {
      const c = cells(l)
      return { nodeName: c[0] || '', targetLv: c[1] || '', reason: c.slice(2).join('|') }
    }).filter(function (t) { return t.nodeName })
    const talents = talentsList.length
      ? { priority: talentsList.map(function (t, i) { t.order = i + 1; return t }) } : null
    const weaponList = lines(d.weaponsText).map(function (l) {
      const c = cells(l)
      return { rank: c[0] || '', name: c[1] || '', reason: c.slice(2).join('|') }
    }).filter(function (w) { return w.name })
    const weapons = weaponList.length ? { recommend: weaponList } : null
    const slotList = lines(d.slotsText).map(function (l) {
      const c = cells(l)
      // 兼容两种写法：槽号|类型|卡名|理由 或 类型|卡名|理由
      let slot = 0
      let type = ''
      let cardName = ''
      let reason = ''
      if (c.length >= 4) {
        slot = Number(c[0]) || 0
        type = c[1]
        cardName = c[2]
        reason = c.slice(3).join('|')
      } else {
        type = c[0]
        cardName = c[1]
        reason = c.slice(2).join('|')
      }
      return { slot: slot, type: type.indexOf('效') >= 0 ? 'effect' : 'attr', cardName: cardName, reason: reason }
    }).filter(function (s) { return s.cardName })
    const attrList = lines(d.attrText)
    const effectList = lines(d.effectText)
    const cards = (slotList.length || attrList.length || effectList.length || d.comboText.trim())
      ? { slots: slotList, attrPriority: attrList, effectPriority: effectList, combo: d.comboText.trim() } : null
    const compList = lines(d.compsText).map(function (l) {
      const c = cells(l)
      return {
        name: c[0] || '',
        members: (c[1] || '').split('/').map(function (s) { return s.trim() }).filter(Boolean),
        rotation: c[2] || '',
        note: c.slice(3).join('|')
      }
    }).filter(function (t) { return t.name })
    const altList = lines(d.altText).map(function (l) {
      const c = cells(l)
      return { replaceWho: c[0] || '', useWho: c[1] || '', reason: c.slice(2).join('|') }
    }).filter(function (a) { return a.useWho })
    const teams = (d.coreText.trim() || compList.length || altList.length)
      ? { core: d.coreText.trim(), comps: compList, alternatives: altList } : null

    const guide = { updatedAt: todayStr(), skills: skills }
    if (chain) guide.chain = chain
    if (materials) guide.materials = materials
    if (talents) guide.talents = talents
    if (weapons) guide.weapons = weapons
    if (cards) guide.cards = cards
    if (teams) guide.teams = teams
    const hasContent = skills.length || chain || materials || talents || weapons || cards || teams
    return hasContent ? guide : null
  },

  doSave(guide) {
    const positions = lines(this.data.positionsText).map(function (l) {
      const c = cells(l)
      return { school: c[0] || '', position: c[1] || '', via: c[2] || '' }
    }).filter(function (p) { return p.school })
    this.setData({ saving: true })
    util.callCloud('feedback', {
      action: 'saveGuide',
      id: this.data.id,
      name: this.data.name,
      guide: guide,
      tagline: this.data.tagline.trim(),
      positions: positions,
      images: this.data.images
    }).then(res => {
      this.setData({ saving: false })
      if (res && res.code === 0) {
        wx.showToast({ title: '已保存', icon: 'success' })
        setTimeout(function () { wx.navigateBack() }, 600)
      } else {
        wx.showToast({ title: (res && res.msg) || '保存失败', icon: 'none' })
      }
    }).catch(err => {
      this.setData({ saving: false })
      wx.showToast({
        title: util.isNetworkError(err) ? '网络异常，请重试' : '云服务不可用，请稍后再试',
        icon: 'none'
      })
    })
  }
})
