/**
 * admin/char-editor.js — 网页版「角色词条」编辑器
 *
 * 能力对齐小程序内 packageA/pages/guide-editor（深度攻略 ①~⑦），
 * 另外补齐基础信息与立绘字段（小程序里这些只能靠改库/同步）。
 *
 * 数据流：admin-api（口令换 token）→ listChars / getChar → 表单 → saveChar 白名单写库
 * 填写约定与小程序完全一致：多行内容「每行一条」，条目内用「|」分隔字段；留空模块不写库。
 */
(function () {
  'use strict';

  var API = 'admin-api';
  var TOKEN_KEY = 'gh_admin_token';

  var ELEMENTS = ['光', '暗', '岩', '冰', '火', '水', '风'];
  var ELEMENT_EN = { '光': 'Light', '暗': 'Dark', '岩': 'Geo', '冰': 'Cryo', '火': 'Fire', '水': 'Hydro', '风': 'Anemo' };
  var SKILL_TYPES = [
    { key: 'basic', label: '普攻' },
    { key: 'active', label: '主动技能' },
    { key: 'passive', label: '被动机制' },
    { key: 'ultimate', label: '终结技' },
    { key: 'introLink', label: '入场连携' },
    { key: 'outroLink', label: '退场连携' },
    { key: 'break', label: '破韧特性' }
  ];
  var RATING_LABELS = ['★ 边际提升', '★★ 数值显著', '★★★ 机制质变'];

  var S = {
    token: '',
    list: [],
    currentId: '',
    doc: null,
    form: null,
    dirty: false,
    busy: false,
    urlCache: {},   // fileID -> {url, exp}
    listLoaded: false
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }
  function toast(msg, isErr) {
    if (window.ADMIN && window.ADMIN.toast) window.ADMIN.toast(msg, isErr);
    else console.log(msg);
  }
  function app() { return window.ADMIN ? window.ADMIN.getApp() : null; }
  function connected() { return !!(window.ADMIN && window.ADMIN.isConnected()); }

  /* ================= 接口 ================= */
  function call(action, data) {
    var a = app();
    if (!a) return Promise.reject(new Error('未连接云环境'));
    var payload = Object.assign({ action: action, token: S.token }, data || {});
    return a.callFunction({ name: API, data: payload }).then(function (res) {
      var r = (res && res.result) || res || {};
      if (r.code === 401) {
        S.token = '';
        try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
        // 统一走全页门禁，而不是只弹本页的小闸门
        if (window.ADMIN && window.ADMIN.relock) {
          window.ADMIN.relock('登录已失效，请重新输入口令');
        } else {
          showGate('登录已失效，请重新输入口令');
        }
        throw new Error(r.msg || '未登录');
      }
      if (r.code !== 0) throw new Error(r.msg || ('接口错误 ' + r.code));
      return r.data;
    });
  }

  /* ================= 云文件 → 可显示链接 ================= */
  function resolveUrls(ids) {
    var a = app();
    var need = [];
    var map = {};
    var now = Date.now();
    (ids || []).forEach(function (id) {
      if (typeof id !== 'string' || id.indexOf('cloud://') !== 0) return;
      var c = S.urlCache[id];
      if (c && c.exp > now) { map[id] = c.url; return; }
      if (need.indexOf(id) < 0) need.push(id);
    });
    if (!a || !need.length) return Promise.resolve(map);

    var chunks = [];
    for (var i = 0; i < need.length; i += 40) chunks.push(need.slice(i, i + 40));
    return Promise.all(chunks.map(function (chunk) {
      return a.getTempFileURL({ fileList: chunk }).then(function (res) {
        ((res && res.fileList) || []).forEach(function (f) {
          if (f.tempFileURL) {
            map[f.fileID] = f.tempFileURL;
            S.urlCache[f.fileID] = { url: f.tempFileURL, exp: Date.now() + 45 * 60 * 1000 };
          }
        });
      }).catch(function (e) { console.warn('[tempURL]', e); });
    })).then(function () { return map; });
  }

  function setImg(el, fileID) {
    if (!el) return;
    if (!fileID) {
      el.removeAttribute('src');
      el.classList.add('ph');
      return;
    }
    if (fileID.indexOf('cloud://') !== 0) {
      el.src = fileID;
      el.classList.remove('ph');
      return;
    }
    resolveUrls([fileID]).then(function (map) {
      if (map[fileID]) { el.src = map[fileID]; el.classList.remove('ph'); }
    });
  }

  /* ================= 登录门 ================= */
  function showGate(msg) {
    $('charGate').hidden = false;
    $('charEditorEmpty').hidden = true;
    $('charForm').hidden = true;
    if (msg) $('charGate').querySelector('.gate-sub').textContent = msg;
  }
  function hideGate() { $('charGate').hidden = true; }

  function login() {
    var pwd = $('adminPwd').value;
    if (!pwd) { toast('请输入口令', true); return; }
    var a = app();
    if (!a) { toast('请先点右上角「连接云存储」', true); return; }
    $('btnLogin').disabled = true;
    $('btnLogin').textContent = '校验中…';
    a.callFunction({ name: API, data: { action: 'login', password: pwd } }).then(function (res) {
      var r = (res && res.result) || res || {};
      if (r.code !== 0) throw new Error(r.msg || '口令不正确');
      S.token = r.data.token;
      try { sessionStorage.setItem(TOKEN_KEY, S.token); } catch (e) {}
      $('adminPwd').value = '';
      hideGate();
      toast('已进入管理模式');
      loadList();
    }).catch(function (e) {
      toast(e.message || '登录失败', true);
      $('charGate').querySelector('.gate-sub').textContent = (e.message || '登录失败') + '（云函数 admin-api 是否已部署？）';
    }).then(function () {
      $('btnLogin').disabled = false;
      $('btnLogin').textContent = '进入';
    });
  }

  /* ================= 列表 ================= */
  function loadList() {
    if (!connected()) {
      $('charListEmpty').textContent = '请先点右上角「连接云存储」';
      return Promise.resolve();
    }
    $('charListEmpty').textContent = '加载中…';
    return call('listChars').then(function (list) {
      S.list = list || [];
      S.listLoaded = true;
      $('charStatHint').textContent = '共 ' + S.list.length + ' 条 · ' +
        S.list.filter(function (d) { return d.status === 'published' }).length + ' 条已发布';
      renderList();
    }).catch(function (e) {
      $('charListEmpty').textContent = '加载失败：' + (e.message || e);
      if (!S.token) showGate();
    });
  }

  function statusTag(st) {
    if (st === 'published') return '<span class="tag-mini pub">已发布</span>';
    if (st === 'draft') return '<span class="tag-mini draft">草稿</span>';
    if (st === 'archived') return '<span class="tag-mini arc">已归档</span>';
    return '<span class="tag-mini">未设置</span>';
  }

  function renderList() {
    var box = $('charList');
    var kw = ($('charSearch').value || '').trim().toLowerCase();
    var list = S.list.filter(function (d) {
      if (!kw) return true;
      return [d._id, d.name, d.nameEn, d.spiritName, d.faction, d.position]
        .join(' ').toLowerCase().indexOf(kw) >= 0;
    });
    $('charCount').textContent = list.length;
    $('charListEmpty').style.display = list.length ? 'none' : 'block';
    if (!list.length) {
      $('charListEmpty').textContent = kw ? '没有匹配的角色' : '还没有角色，点「＋ 新建」';
      box.innerHTML = '';
      return;
    }
    box.innerHTML = list.map(function (d) {
      var av = d.portrait || d.cover;
      var avatar = av
        ? '<img class="char-av" data-fid="' + esc(av) + '" alt="">'
        : '<div class="char-av-ph">' + esc((d.name || '?').slice(0, 1)) + '</div>';
      return '<div class="char-item' + (d._id === S.currentId ? ' active' : '') + '" data-id="' + esc(d._id) + '">' +
        avatar +
        '<div class="char-meta">' +
          '<div class="char-name">' + esc(d.name || d._id) +
            (d.rarity ? '<span class="tag-mini">' + d.rarity + '★</span>' : '') +
            (d.element ? '<span class="tag-mini">' + esc(d.element) + '</span>' : '') +
          '</div>' +
          '<div class="char-sub">' + esc(d._id) + (d.spiritName ? ' · 使灵 ' + esc(d.spiritName) : '') + '</div>' +
        '</div>' +
        statusTag(d.status) + (d.hasGuide ? '<span class="tag-mini guide">攻略</span>' : '') +
      '</div>';
    }).join('');

    // 头像异步换成临时链接
    var imgs = box.querySelectorAll('img[data-fid]');
    Array.prototype.forEach.call(imgs, function (img) {
      setImg(img, img.getAttribute('data-fid'));
    });
  }

  /* ================= 表单模型 ================= */
  function emptyForm(id) {
    var nodes = [];
    for (var i = 1; i <= 6; i++) nodes.push({ layer: i, name: '', desc: '', rating: 1 });
    return {
      id: id || '',
      isNew: !id,
      name: '', nameEn: '', rarity: 5, element: '光', faction: '', position: '',
      role: '', weapon: '', gender: '', spiritName: '', spiritEn: '', status: 'published',
      desc: '', quote: '', tagline: '', positionsText: '',
      cover: '', portrait: '', hd: '', spiritCover: '', images: [],
      skills: [],
      nodes: nodes,
      chainSummary: '', chainRecommend: '',
      materialsText: '', totalText: '', talentsText: '',
      weaponsText: '', slotsText: '', attrText: '', effectText: '', comboText: '',
      coreText: '', compsText: '', altText: ''
    };
  }

  function lines(text) {
    return String(text || '').split('\n').map(function (s) { return s.trim() }).filter(Boolean);
  }
  function cells(line) { return line.split('|').map(function (s) { return s.trim() }) }
  function todayStr() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function docToForm(d) {
    var f = emptyForm(d._id);
    f.isNew = false;
    ['name', 'nameEn', 'faction', 'position', 'role', 'weapon', 'gender', 'spiritName', 'spiritEn',
      'desc', 'quote', 'tagline', 'cover', 'portrait', 'hd', 'spiritCover'].forEach(function (k) {
      f[k] = d[k] || '';
    });
    f.rarity = Number(d.rarity) || 5;
    f.element = d.element || '光';
    f.status = d.status || 'published';
    f.images = Array.isArray(d.images) ? d.images.slice() : [];
    // 兼容早期误存的 "[object Object]" 字符串，忽略掉，避免打开后再次写回坏数据
    f.positionsText = (d.positions || []).filter(function (p) {
      return p && typeof p === 'object' && !Array.isArray(p);
    }).map(function (p) {
      return [p.school || '', p.position || '', p.via || ''].join('|');
    }).filter(function (line) { return line.replace(/\|/g, '').trim(); }).join('\n');

    var g = d.guide || {};
    f.skills = (g.skills || []).map(function (s) {
      return {
        type: s.type || 'active',
        name: s.name || '',
        brief: s.brief || '',
        descText: (s.desc || []).join('\n'),
        mechText: (s.mechanics || []).map(function (m) { return (m.title || '') + '|' + (m.text || '') }).join('\n'),
        levelsText: (s.levels || []).map(function (l) { return (l.lv || '') + '|' + (l.text || '') }).join('\n'),
        source: s.source || ''
      };
    });
    ((g.chain && g.chain.nodes) || []).forEach(function (n, i) {
      if (i > 5) return;
      f.nodes[i] = { layer: i + 1, name: n.name || '', desc: n.desc || '', rating: Number(n.rating) || 1 };
    });
    f.chainSummary = (g.chain && g.chain.summary) || '';
    f.chainRecommend = (g.chain && g.chain.recommend) || '';
    var matLines = function (arr) {
      return (arr || []).map(function (m) { return [m.name, m.count, m.source].join('|') }).join('\n');
    };
    f.materialsText = matLines(g.materials && g.materials.breakthrough);
    f.totalText = matLines(g.materials && g.materials.total);
    f.talentsText = ((g.talents && g.talents.priority) || []).map(function (t) {
      return [t.nodeName, t.targetLv, t.reason].join('|');
    }).join('\n');
    f.weaponsText = ((g.weapons && g.weapons.recommend) || []).map(function (w) {
      return [w.rank, w.name, w.reason].join('|');
    }).join('\n');
    f.slotsText = ((g.cards && g.cards.slots) || []).map(function (s) {
      return [s.slot || '', s.type === 'effect' ? '效果' : '属性', s.cardName, s.reason].join('|');
    }).join('\n');
    f.attrText = ((g.cards && g.cards.attrPriority) || []).join('\n');
    f.effectText = ((g.cards && g.cards.effectPriority) || []).join('\n');
    f.comboText = (g.cards && g.cards.combo) || '';
    f.coreText = (g.teams && g.teams.core) || '';
    f.compsText = ((g.teams && g.teams.comps) || []).map(function (t) {
      return [t.name, (t.members || []).join('/'), t.rotation || '', t.note || ''].join('|');
    }).join('\n');
    f.altText = ((g.teams && g.teams.alternatives) || []).map(function (a) {
      return [a.replaceWho, a.useWho, a.reason].join('|');
    }).join('\n');
    return f;
  }

  /* ================= 表单 HTML ================= */
  function fld(label, field, opts) {
    opts = opts || {};
    var val = esc(S.form[field] || '');
    var tag = opts.textarea
      ? '<textarea data-f="' + field + '" rows="' + (opts.rows || 3) + '" placeholder="' + esc(opts.ph || '') + '">' + val + '</textarea>'
      : '<input type="text" data-f="' + field + '" value="' + val + '" placeholder="' + esc(opts.ph || '') + '">';
    return '<div class="fld">' +
      '<label>' + label + (opts.req ? '<span class="req">*</span>' : '') + '</label>' +
      tag + (opts.tip ? '<div class="tip">' + opts.tip + '</div>' : '') +
    '</div>';
  }

  function sel(label, field, options, tip) {
    var cur = S.form[field];
    var opts = options.map(function (o) {
      var v = typeof o === 'string' ? o : o.v;
      var t = typeof o === 'string' ? o : o.t;
      return '<option value="' + esc(v) + '"' + (String(cur) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('');
    return '<div class="fld"><label>' + label + '</label><select data-f="' + field + '">' + opts + '</select>' +
      (tip ? '<div class="tip">' + tip + '</div>' : '') + '</div>';
  }

  function mediaFld(label, field, cls, tip, key) {
    var v = S.form[field] || '';
    return '<div class="fld">' +
      '<label>' + label + '</label>' +
      '<div class="img-fld">' +
        '<img class="img-prev ' + (cls || '') + (v ? '' : ' ph') + '" id="prev_' + field + '" ' +
          (v ? 'data-fid="' + esc(v) + '"' : '') + ' alt="">' +
        '<div class="img-main">' +
          '<div class="row">' +
            '<input type="text" data-f="' + field + '" value="' + esc(v) + '" placeholder="cloud://... 或留空">' +
            '<button class="btn-ghost" data-upload="' + field + '" data-key="' + esc(key || '') + '">上传</button>' +
          '</div>' +
          (tip ? '<div class="tip">' + tip + '</div>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function sec(no, title, desc, bodyHtml, collapsed) {
    return '<section class="sec' + (collapsed ? ' collapsed' : '') + '">' +
      '<div class="sec-head" data-sec>' +
        '<span class="sec-title">' + no + ' ' + title + '</span>' +
        '<span class="sec-desc">' + desc + '</span>' +
        '<span class="spacer"></span><span class="sec-caret">▼</span>' +
      '</div>' +
      '<div class="sec-body">' + bodyHtml + '</div>' +
    '</section>';
  }

  function renderForm() {
    var f = S.form;
    var box = $('charForm');
    box.hidden = false;
    $('charEditorEmpty').hidden = true;

    var head = '<div class="ed-head">' +
      '<h2>' + esc(f.isNew ? '新建角色' : (f.name || f.id)) + '</h2>' +
      '<span class="ed-id">' + esc(f.id || '(待填写 ID)') + '</span>' +
      '<span class="spacer"></span>' +
      (f.isNew ? '' : '<button class="btn-danger" id="btnDeleteChar">删除角色</button>') +
    '</div>';

    var idFld = f.isNew
      ? fld('角色 ID <span style="color:var(--caption)">（小写字母/数字/下划线，保存后不可改）</span>', 'id', {
          req: true, ph: '例如 pata / xiuyite', tip: '与图片命名一致最省事：<code>pata</code> → <code>pata_landscape.jpg</code>'
        })
      : '';

    // ① 基础信息
    var basic =
      '<div class="grid2">' +
        (idFld || '') +
        fld('名称', 'name', { req: true, ph: '例如 帕塔' }) +
      '</div>' +
      '<div class="grid3">' +
        fld('英文名', 'nameEn', { ph: 'PATA' }) +
        sel('稀有度', 'rarity', [{ v: 5, t: '5★' }, { v: 4, t: '4★' }]) +
        sel('元素', 'element', ELEMENTS) +
      '</div>' +
      '<div class="grid3">' +
        fld('阵营', 'faction', { ph: '金羊毛猎宝团' }) +
        fld('定位', 'position', { ph: '破防核心' }) +
        fld('职责', 'role', { ph: '辅助输出' }) +
      '</div>' +
      '<div class="grid3">' +
        fld('武器', 'weapon', { ph: '钥匙·工具' }) +
        sel('性别', 'gender', [{ v: '', t: '未设置' }, '女', '男']) +
        sel('状态', 'status', [
          { v: 'published', t: '已发布（线上可见）' },
          { v: 'draft', t: '草稿（不可见）' },
          { v: 'archived', t: '已归档（不可见）' }
        ]) +
      '</div>' +
      '<div class="grid2">' +
        fld('契约使灵', 'spiritName', { ph: '金羊毛' }) +
        fld('使灵英文名', 'spiritEn', { ph: 'Chrysocorn' }) +
      '</div>';

    // ② 文案
    var copy =
      fld('一句话定位（≤30 字，详情页标题下）', 'tagline', { ph: '高机动刺杀，追击流核心输出' }) +
      fld('角色简介', 'desc', { textarea: true, rows: 3, ph: '角色背景与设定，1~3 句' }) +
      fld('台词', 'quote', { textarea: true, rows: 2, ph: '角色代表台词' });

    // ③ 图片
    var media =
      '<div class="grid2">' +
        mediaFld('横版立绘 cover', 'cover', 'wide', '详情页顶部主视觉，落 <code>images/characters/landscape/</code>', 'landscape') +
        mediaFld('头像 portrait', 'portrait', 'tall', '列表/首页头像，落 <code>images/characters/portrait/</code>', 'portrait') +
      '</div>' +
      '<div class="grid2">' +
        mediaFld('高清横图 hd', 'hd', 'wide', '不填则由 cover 路径自动推导，<b>文件名必须与横版同名</b>', 'hd') +
        mediaFld('使灵大图 spiritCover', 'spiritCover', 'wide', '落 <code>images/spirits-full/</code>', 'spirit') +
      '</div>' +
      '<div class="fld">' +
        '<label>图解图片（详情页「图解攻略」区，可多张）</label>' +
        '<div class="img-wall" id="imgWall"></div>' +
        '<div class="tip">点 ＋ 上传，自动落到 <code>images/characters/' + esc(f.id || 'id') + '/</code></div>' +
      '</div>';

    // ④ 基础信息（攻略侧）
    var g1 =
      fld('定位切换（每行：流派|定位|切换方式）', 'positionsText', {
        textarea: true, rows: 3,
        ph: '追击|追击输出|天赋+万相卡\n灵愈|治疗辅助|万相卡+环链'
      }) +
      '<div class="tip" style="font-size:11.5px;color:var(--caption)">一句话定位在「② 文案」里编辑，详情页攻略区顶部用的是同一个字段。</div>';

    // ⑤ 技能
    var skills =
      '<div id="skillList"></div>' +
      '<button class="btn-add" id="btnAddSkill">＋ 添加技能</button>';

    // ⑥ 环链
    var chainRows = f.nodes.map(function (n, i) {
      var opts = RATING_LABELS.map(function (l, ri) {
        return '<option value="' + (ri + 1) + '"' + (n.rating === ri + 1 ? ' selected' : '') + '>' + l + '</option>';
      }).join('');
      return '<div class="chain-row">' +
        '<div class="chain-tag">环链·' + n.layer + '</div>' +
        '<div class="chain-body">' +
          '<div class="row">' +
            '<input type="text" data-node="' + i + '" data-nf="name" value="' + esc(n.name) + '" placeholder="层名（可空）">' +
            '<select data-node="' + i + '" data-nf="rating">' + opts + '</select>' +
          '</div>' +
          '<textarea data-node="' + i + '" data-nf="desc" rows="2" placeholder="该层效果描述（未公布可留空）">' + esc(n.desc) + '</textarea>' +
        '</div>' +
      '</div>';
    }).join('');
    var chain = chainRows +
      fld('总结论（≤60 字）', 'chainSummary', { textarea: true, rows: 2, ph: '关键层为 2 层质变，6 层完全体' }) +
      fld('推荐档位', 'chainRecommend', { ph: '2 层（平民）/ 6 层（氪佬）' });

    // ⑦ 养成
    var grow =
      fld('升级与突破材料（每行：名称|数量|来源）', 'materialsText', {
        textarea: true, rows: 4, ph: '结晶碎屑|80|周本「回响之地」\n岩之印|200|世界探索'
      }) +
      fld('合计（每行同上，可空）', 'totalText', { textarea: true, rows: 3, ph: '结晶碎屑|480|全等级合计' }) +
      fld('时之树加点优先级（每行：节点名|目标等级|理由）', 'talentsText', {
        textarea: true, rows: 3, ph: '强攻主输出节点|满级|伤害占比最高'
      });

    // ⑧ 配装
    var gear =
      fld('武器推荐（每行：档位|名称|理由）', 'weaponsText', {
        textarea: true, rows: 3, ph: '专武|回环之钥|重击倍率加成契合核心输出手法'
      }) +
      fld('万相卡 6 槽（每行：槽号|类型|卡名|理由，类型填 属性 或 效果）', 'slotsText', {
        textarea: true, rows: 4, ph: '1|属性|岩伤强化卡|岩属性为主力输出'
      }) +
      '<div class="grid2">' +
        fld('属性类词条优先级（每行一条）', 'attrText', { textarea: true, rows: 3, ph: '攻击百分比' }) +
        fld('效果类词条优先级（每行一条）', 'effectText', { textarea: true, rows: 3, ph: '连携增伤' }) +
      '</div>' +
      fld('组合效果说明', 'comboText', { ph: '3+3 混搭触发协同加成（待验证）' });

    // ⑨ 配队
    var team =
      fld('核心机制（≤60 字）', 'coreText', { textarea: true, rows: 2, ph: '依靠破韧削韧创造输出窗口' }) +
      fld('主流阵容（每行：阵容名|成员1/成员2/成员3|循环轴|说明）', 'compsText', {
        textarea: true, rows: 3, ph: '破击追猎队|帕塔/影哨/絮语|帕塔起手破韧→影哨追击|泛用速刷'
      }) +
      fld('下位替代（每行：替换谁|用谁|损失说明）', 'altText', {
        textarea: true, rows: 2, ph: '影哨|任意追击流角色|连携频次下降'
      });

    box.innerHTML = head +
      sec('①', '基础信息', '线上列表与详情页直接读取', basic) +
      sec('②', '文案', '简介 / 台词 / 一句话定位', copy, true) +
      sec('③', '图片', '上传即写回字段', media, true) +
      sec('④', '攻略 · 基础', '深度攻略顶部', g1, true) +
      sec('⑤', '攻略 · 技能详解', '与小程序内编辑一致', skills, true) +
      sec('⑥', '攻略 · 环链', '6 层固定', chain, true) +
      sec('⑦', '攻略 · 养成', '材料 / 合计 / 时之树', grow, true) +
      sec('⑧', '攻略 · 武器与万相卡', '配装推荐', gear, true) +
      sec('⑨', '攻略 · 配队思路', '核心机制 / 阵容 / 替代', team, true) +
      '<div class="save-bar">' +
        '<button class="btn-primary" id="btnSaveChar">保存角色</button>' +
        '<button class="btn-ghost" id="btnResetChar">撤销修改</button>' +
        '<span class="spacer"></span>' +
        '<span class="dirty" id="dirtyHint"></span>' +
      '</div>';

    renderSkills();
    renderWall();
    bindFormEvents();

    // 图片预览
    ['cover', 'portrait', 'hd', 'spiritCover'].forEach(function (k) {
      var img = $('prev_' + k);
      if (img && S.form[k]) setImg(img, S.form[k]);
    });
    updateDirty();
  }

  function renderSkills() {
    var box = $('skillList');
    if (!box) return;
    if (!S.form.skills.length) {
      box.innerHTML = '<div class="tip" style="font-size:11.5px;color:var(--caption)">还没有技能，点下面「添加技能」</div>';
      return;
    }
    box.innerHTML = S.form.skills.map(function (s, i) {
      var typeOpts = SKILL_TYPES.map(function (t) {
        return '<option value="' + t.key + '"' + (s.type === t.key ? ' selected' : '') + '>' + t.label + '</option>';
      }).join('');
      return '<div class="skill-card">' +
        '<div class="skill-head">' +
          '<select data-sk="' + i + '" data-sf="type">' + typeOpts + '</select>' +
          '<span class="spacer"></span>' +
          '<button class="del" data-delsk="' + i + '">删除</button>' +
        '</div>' +
        '<div class="grid2">' +
          '<div class="fld"><label>技能名</label><input type="text" data-sk="' + i + '" data-sf="name" value="' + esc(s.name) + '" placeholder="普通攻击·回环斩"></div>' +
          '<div class="fld"><label>简述（≤20 字）</label><input type="text" data-sk="' + i + '" data-sf="brief" value="' + esc(s.brief) + '" placeholder="四段连击，重击可破韧"></div>' +
        '</div>' +
        '<div class="fld"><label>效果描述（每行一段）</label><textarea data-sk="' + i + '" data-sf="descText" rows="3" placeholder="进行至多四段的连续攻击，造成岩属性伤害。">' + esc(s.descText) + '</textarea></div>' +
        '<div class="fld"><label>机制注解（每行：标题|说明）</label><textarea data-sk="' + i + '" data-sf="mechText" rows="2" placeholder="环印获取|每次命中获取1层环印，上限3层">' + esc(s.mechText) + '</textarea></div>' +
        '<div class="fld"><label>倍率表（每行：等级|数值，留空=待官方公布）</label><textarea data-sk="' + i + '" data-sf="levelsText" rows="2" placeholder="1|一段 45.0% / 重击 120.0%">' + esc(s.levelsText) + '</textarea></div>' +
        '<div class="fld"><label>来源标注</label><input type="text" data-sk="' + i + '" data-sf="source" value="' + esc(s.source) + '" placeholder="官方演示视频 / 公告 / 实机实测"></div>' +
      '</div>';
    }).join('');
  }

  function renderWall() {
    var wall = $('imgWall');
    if (!wall) return;
    var imgs = S.form.images.map(function (id, i) {
      return '<div class="wall-item">' +
        '<img data-wall="' + i + '" data-fid="' + esc(id) + '" alt="">' +
        '<button class="wall-del" data-delimg="' + i + '">×</button>' +
      '</div>';
    }).join('');
    wall.innerHTML = imgs + '<div class="wall-add" id="wallAdd">＋</div>';
    Array.prototype.forEach.call(wall.querySelectorAll('img[data-fid]'), function (img) {
      setImg(img, img.getAttribute('data-fid'));
    });
  }

  /* ================= 事件 ================= */
  // 幂等绑定：renderSkills 之后会重复调用 bindFormEvents，避免同一元素叠加多次监听
  function on(el, evt, fn) {
    if (!el) return;
    el._ce = el._ce || {};
    if (el._ce[evt]) return;
    el._ce[evt] = 1;
    el.addEventListener(evt, fn);
  }

  function bindFormEvents() {
    var box = $('charForm');

    // 折叠
    box.querySelectorAll('.sec-head').forEach(function (h) {
      on(h, 'click', function () { h.parentNode.classList.toggle('collapsed'); });
    });

    // 基础输入
    box.querySelectorAll('[data-f]').forEach(function (el) {
      var handler = function () {
        var f = el.getAttribute('data-f');
        if (f === 'rarity') S.form.rarity = Number(el.value);
        else S.form[f] = el.value;
        if (f === 'name' && S.form.isNew) {
          // 新建时自动建议 ID（仅在用户还没手填时）
          var idEl = box.querySelector('[data-f="id"]');
          if (idEl && !idEl.value) {
            var guess = String(el.value).toLowerCase().replace(/[^a-z0-9_-]/g, '');
            if (guess) idEl.value = guess;
          }
        }
        if (f === 'id') S.form.id = el.value.trim();
        if (f === 'cover' || f === 'portrait' || f === 'hd' || f === 'spiritCover') {
          var img = $('prev_' + f);
          if (img) { img.removeAttribute('src'); setImg(img, el.value.trim()); }
        }
        markDirty();
      };
      on(el, 'input', handler);
      on(el, 'change', handler);
    });

    // 环链
    box.querySelectorAll('[data-node]').forEach(function (el) {
      var handler = function () {
        var i = Number(el.getAttribute('data-node'));
        var nf = el.getAttribute('data-nf');
        S.form.nodes[i][nf] = nf === 'rating' ? Number(el.value) : el.value;
        markDirty();
      };
      on(el, 'input', handler);
      on(el, 'change', handler);
    });

    // 技能
    box.querySelectorAll('[data-sk]').forEach(function (el) {
      var handler = function () {
        var i = Number(el.getAttribute('data-sk'));
        var sf = el.getAttribute('data-sf');
        S.form.skills[i][sf] = el.value;
        markDirty();
      };
      on(el, 'input', handler);
      on(el, 'change', handler);
    });
    box.querySelectorAll('[data-delsk]').forEach(function (b) {
      on(b, 'click', function () {
        S.form.skills.splice(Number(b.getAttribute('data-delsk')), 1);
        renderSkills();
        bindFormEvents();
        markDirty();
      });
    });

    on($('btnAddSkill'), 'click', function () {
      S.form.skills.push({ type: 'active', name: '', brief: '', descText: '', mechText: '', levelsText: '', source: '' });
      renderSkills();
      bindFormEvents();
      markDirty();
    });

    // 图片墙
    on($('wallAdd'), 'click', function () { pickFiles(function (files) { uploadWall(files); }, true); });
    box.querySelectorAll('[data-delimg]').forEach(function (b) {
      on(b, 'click', function () {
        S.form.images.splice(Number(b.getAttribute('data-delimg')), 1);
        renderWall();
        bindFormEvents();
        markDirty();
      });
    });

    // 单个图片上传
    box.querySelectorAll('[data-upload]').forEach(function (b) {
      on(b, 'click', function () {
        var field = b.getAttribute('data-upload');
        var key = b.getAttribute('data-key');
        pickFiles(function (files) {
          if (!files.length) return;
          uploadMedia(field, key, files[0], b);
        }, false);
      });
    });

    on($('btnSaveChar'), 'click', saveChar);

    on($('btnResetChar'), 'click', function () {
      if (!confirm('撤销本次所有未保存的修改？')) return;
      if (S.form.isNew) { S.form = emptyForm(S.form.id); renderForm(); }
      else if (S.doc) { S.form = docToForm(S.doc); renderForm(); }
      S.dirty = false;
      updateDirty();
    });

    on($('btnDeleteChar'), 'click', deleteChar);
  }

  var filePicker = null;
  var pickCb = null;
  function pickFiles(cb, multiple) {
    if (!filePicker) {
      filePicker = document.createElement('input');
      filePicker.type = 'file';
      filePicker.accept = 'image/*';
      filePicker.style.display = 'none';
      document.body.appendChild(filePicker);
      filePicker.addEventListener('change', function () {
        var files = Array.prototype.slice.call(filePicker.files || []);
        filePicker.value = '';
        if (pickCb) pickCb(files);
      });
    }
    filePicker.multiple = !!multiple;
    pickCb = cb;
    filePicker.click();
  }

  function ext(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? '.' + m[1].toLowerCase() : '.jpg';
  }

  function uploadMedia(field, key, file, btn) {
    var a = app();
    if (!a) { toast('请先连接云存储', true); return; }
    var id = S.form.id || 'tmp';
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) { toast('请先填写角色 ID（字母/数字/下划线）', true); return; }
    var e = ext(file.name);
    var path = '';
    if (key === 'landscape') path = 'images/characters/landscape/' + id + '_landscape' + e;
    else if (key === 'portrait') path = 'images/characters/portrait/' + id + '_portrait' + e;
    else if (key === 'hd') path = 'images/characters/hd-landscape/' + id + '_landscape' + e;
    else if (key === 'spirit') path = 'images/spirits-full/' + (S.form.spiritName || id) + '_full' + e;
    else path = 'images/' + id + e;

    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '上传中…';
    a.uploadFile({ cloudPath: path, filePath: file }).then(function (res) {
      if (!res || !res.fileID) throw new Error('未返回 fileID');
      S.form[field] = res.fileID;
      var input = document.querySelector('#charForm [data-f="' + field + '"]');
      if (input) input.value = res.fileID;
      var img = $('prev_' + field);
      if (img) { img.removeAttribute('src'); setImg(img, res.fileID); }
      markDirty();
      toast('已上传：' + path);
    }).catch(function (err) {
      toast('上传失败：' + (err.message || err), true);
      console.error('[upload]', path, err);
    }).then(function () {
      btn.disabled = false;
      btn.textContent = old;
    });
  }

  function uploadWall(files) {
    var a = app();
    if (!a) { toast('请先连接云存储', true); return; }
    var id = S.form.id || 'tmp';
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) { toast('请先填写角色 ID', true); return; }
    var i = 0, ok = 0;
    toast('上传中 0/' + files.length);
    var next = function () {
      if (i >= files.length) {
        renderWall();
        markDirty();
        toast('已上传 ' + ok + ' 张');
        return;
      }
      var f = files[i];
      var path = 'images/characters/' + id + '/img-' + Date.now() + '-' + Math.floor(Math.random() * 100000) + ext(f.name);
      a.uploadFile({ cloudPath: path, filePath: f }).then(function (res) {
        if (res && res.fileID) { S.form.images.push(res.fileID); ok++; }
      }).catch(function (e) { console.warn('[wall upload]', e); }).then(function () {
        i++;
        toast('上传中 ' + i + '/' + files.length);
        next();
      });
    };
    next();
  }

  /* ================= 脏状态 ================= */
  function markDirty() { S.dirty = true; updateDirty(); }
  function updateDirty() {
    var hint = $('dirtyHint');
    if (!hint) return;
    hint.className = S.dirty ? 'dirty' : 'ok';
    hint.textContent = S.dirty ? '有未保存的修改' : (S.form && !S.form.isNew ? '已是最新' : '');
  }

  /* ================= 保存 ================= */
  function buildGuide() {
    var d = S.form;
    var skills = d.skills.filter(function (s) { return (s.name || '').trim() }).map(function (s) {
      return {
        type: s.type,
        name: s.name.trim(),
        brief: (s.brief || '').trim(),
        desc: lines(s.descText),
        mechanics: lines(s.mechText).map(function (l) {
          var c = cells(l);
          return { title: c[0] || '', text: c.slice(1).join('|') };
        }).filter(function (m) { return m.title }),
        levels: lines(s.levelsText).map(function (l) {
          var c = cells(l);
          return { lv: c[0] || '', text: c.slice(1).join('|') };
        }).filter(function (x) { return x.lv }),
        source: (s.source || '').trim()
      };
    });

    var nodes = d.nodes.filter(function (n) {
      return (n.name || '').trim() || (n.desc || '').trim();
    }).map(function (n) {
      return { layer: n.layer, name: (n.name || '').trim(), desc: (n.desc || '').trim(), rating: n.rating };
    });
    var chain = (nodes.length || d.chainSummary.trim() || d.chainRecommend.trim())
      ? { nodes: nodes, summary: d.chainSummary.trim(), recommend: d.chainRecommend.trim() } : null;

    var matList = lines(d.materialsText).map(function (l) {
      var c = cells(l);
      return { name: c[0] || '', count: c[1] || '', source: c[2] || '' };
    }).filter(function (m) { return m.name });
    var totalList = lines(d.totalText).map(function (l) {
      var c = cells(l);
      return { name: c[0] || '', count: c[1] || '', source: c[2] || '' };
    }).filter(function (m) { return m.name });
    var materials = (matList.length || totalList.length) ? { breakthrough: matList, total: totalList } : null;

    var talentsList = lines(d.talentsText).map(function (l) {
      var c = cells(l);
      return { nodeName: c[0] || '', targetLv: c[1] || '', reason: c.slice(2).join('|') };
    }).filter(function (t) { return t.nodeName });
    var talents = talentsList.length
      ? { priority: talentsList.map(function (t, i) { t.order = i + 1; return t }) } : null;

    var weaponList = lines(d.weaponsText).map(function (l) {
      var c = cells(l);
      return { rank: c[0] || '', name: c[1] || '', reason: c.slice(2).join('|') };
    }).filter(function (w) { return w.name });
    var weapons = weaponList.length ? { recommend: weaponList } : null;

    var slotList = lines(d.slotsText).map(function (l) {
      var c = cells(l);
      var slot = 0, type = '', cardName = '', reason = '';
      if (c.length >= 4) {
        slot = Number(c[0]) || 0; type = c[1]; cardName = c[2]; reason = c.slice(3).join('|');
      } else {
        type = c[0]; cardName = c[1]; reason = c.slice(2).join('|');
      }
      return { slot: slot, type: type.indexOf('效') >= 0 ? 'effect' : 'attr', cardName: cardName, reason: reason };
    }).filter(function (s) { return s.cardName });
    var attrList = lines(d.attrText);
    var effectList = lines(d.effectText);
    var cards = (slotList.length || attrList.length || effectList.length || d.comboText.trim())
      ? { slots: slotList, attrPriority: attrList, effectPriority: effectList, combo: d.comboText.trim() } : null;

    var compList = lines(d.compsText).map(function (l) {
      var c = cells(l);
      return {
        name: c[0] || '',
        members: (c[1] || '').split('/').map(function (s) { return s.trim() }).filter(Boolean),
        rotation: c[2] || '',
        note: c.slice(3).join('|')
      };
    }).filter(function (t) { return t.name });
    var altList = lines(d.altText).map(function (l) {
      var c = cells(l);
      return { replaceWho: c[0] || '', useWho: c[1] || '', reason: c.slice(2).join('|') };
    }).filter(function (a) { return a.useWho });
    var teams = (d.coreText.trim() || compList.length || altList.length)
      ? { core: d.coreText.trim(), comps: compList, alternatives: altList } : null;

    var guide = { updatedAt: todayStr(), skills: skills };
    if (chain) guide.chain = chain;
    if (materials) guide.materials = materials;
    if (talents) guide.talents = talents;
    if (weapons) guide.weapons = weapons;
    if (cards) guide.cards = cards;
    if (teams) guide.teams = teams;

    var hasContent = skills.length || chain || materials || talents || weapons || cards || teams;
    return hasContent ? guide : {};
  }

  function saveChar() {
    if (S.busy) return;
    var f = S.form;
    var id = String(f.id || '').trim();
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) { toast('角色 ID 不合法（字母/数字/下划线，2-40 位）', true); return; }
    if (!String(f.name || '').trim()) { toast('请填写角色名称', true); return; }
    if (ELEMENTS.indexOf(f.element) < 0) { toast('请选择元素', true); return; }

    var positions = lines(f.positionsText).map(function (l) {
      var c = cells(l);
      return { school: c[0] || '', position: c[1] || '', via: c[2] || '' };
    }).filter(function (p) { return p.school });

    var patch = {
      name: f.name,
      nameEn: f.nameEn,
      rarity: Number(f.rarity) || 5,
      element: f.element,
      elementEn: ELEMENT_EN[f.element] || '',
      faction: f.faction,
      position: f.position,
      role: f.role,
      weapon: f.weapon,
      gender: f.gender,
      spiritName: f.spiritName,
      spiritEn: f.spiritEn,
      status: f.status,
      desc: f.desc,
      quote: f.quote,
      tagline: f.tagline,
      cover: f.cover,
      portrait: f.portrait,
      hd: f.hd,
      spiritCover: f.spiritCover,
      positions: positions,
      images: f.images,
      guide: buildGuide()
    };

    var guideKeys = Object.keys(patch.guide || {});
    var msg = '保存后立即对全部用户生效。\n\n角色：' + patch.name + '（' + id + '）\n' +
      '状态：' + (patch.status === 'published' ? '已发布' : patch.status === 'draft' ? '草稿' : '已归档') + '\n' +
      '攻略：' + (guideKeys.length > 1 ? '包含 ' + (patch.guide.skills || []).length + ' 个技能等模块' : '空（将清空该角色攻略）');
    if (!confirm(msg)) return;

    S.busy = true;
    var btn = $('btnSaveChar');
    btn.disabled = true;
    btn.textContent = '保存中…';
    call('saveChar', { id: id, patch: patch }).then(function () {
      S.dirty = false;
      toast('已保存');
      return loadList().then(function () {
        // 保存后重新拉一次文档，拿到服务端 updateTime 与最新 guide
        return call('getChar', { id: id }).then(function (doc) {
          S.doc = doc;
          S.currentId = id;
          S.form = docToForm(doc);
          S.form.isNew = false;
          renderForm();
          updateDirty();
          renderList();
        });
      });
    }).catch(function (e) {
      toast('保存失败：' + (e.message || e), true);
    }).then(function () {
      S.busy = false;
      btn.disabled = false;
      btn.textContent = '保存角色';
    });
  }

  /* ================= 删除确认 =================
   * 不用原生 prompt：内嵌浏览器 / 预览面板常会直接吞掉 dialog（返回 null），
   * 表现就是「点删除没反应」。改成页内弹窗，并提供「填入 ID」避免手输误差。
   */
  function confirmDelete(id, name, onOk) {
    var mask = document.createElement('div');
    mask.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(12,16,28,.72);' +
      'display:flex;align-items:center;justify-content:center;padding:20px';
    var box = document.createElement('div');
    box.style.cssText = 'width:min(430px,100%);background:#fff;border-radius:14px;padding:22px 24px;' +
      'box-shadow:0 18px 60px rgba(0,0,0,.35);color:#1c2333;font-size:13px';
    box.innerHTML =
      '<div style="font-size:17px;font-weight:700;margin-bottom:10px">删除角色</div>' +
      '<div style="line-height:1.75;color:#5b6478;margin-bottom:14px">' +
        '将删除「' + esc(name || id) + '」的数据库文档。云存储图片会保留；' +
        '小程序端会同步下架，不再显示该角色。<br>' +
        '请输入角色 ID 二次确认：<b style="color:#c0392b;user-select:all">' + esc(id) + '</b></div>' +
      '<div style="display:flex;gap:8px;margin-bottom:10px">' +
        '<input id="ghDelInput" type="text" autocomplete="off" spellcheck="false" placeholder="输入角色 ID" ' +
          'style="flex:1;min-width:0;padding:9px 11px;border:1px solid #d6dbe5;border-radius:8px;font-size:13px;outline:none">' +
        '<button id="ghDelFill" type="button" style="padding:9px 12px;border:1px solid #d6dbe5;' +
          'background:#f5f7fa;border-radius:8px;font-size:12px;cursor:pointer;white-space:nowrap">填入 ID</button>' +
      '</div>' +
      '<div id="ghDelErr" style="display:none;color:#c0392b;font-size:12px;margin-bottom:10px"></div>' +
      '<div style="display:flex;justify-content:flex-end;gap:10px">' +
        '<button id="ghDelCancel" type="button" style="padding:9px 16px;border:1px solid #d6dbe5;' +
          'background:#fff;border-radius:8px;font-size:13px;cursor:pointer">取消</button>' +
        '<button id="ghDelOk" type="button" style="padding:9px 16px;border:0;background:#c0392b;' +
          'color:#fff;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">确认删除</button>' +
      '</div>';
    mask.appendChild(box);
    document.body.appendChild(mask);

    var input = box.querySelector('#ghDelInput');
    var err = box.querySelector('#ghDelErr');
    function onKey(e) {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') submit();
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
    }
    function submit() {
      var typed = String(input.value || '').trim();
      if (typed !== String(id)) {
        err.textContent = 'ID 不匹配（区分大小写、不要带空格），已阻止删除';
        err.style.display = 'block';
        input.focus();
        return;
      }
      close();
      onOk(typed);
    }
    box.querySelector('#ghDelFill').addEventListener('click', function () {
      input.value = String(id);
      err.style.display = 'none';
      input.focus();
      input.select();
    });
    box.querySelector('#ghDelCancel').addEventListener('click', close);
    box.querySelector('#ghDelOk').addEventListener('click', submit);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    document.addEventListener('keydown', onKey);
    input.focus();
  }

  function deleteChar() {
    var f = S.form;
    if (!f || f.isNew) return;
    var id = String(f.id || '').trim();
    if (!id) { toast('缺少角色 ID，无法删除', true); return; }
    confirmDelete(id, f.name, function (typed) {
      S.busy = true;
      call('deleteChar', { id: id, confirmId: typed }).then(function () {
        toast('已删除，小程序端将不再显示该角色');
        S.currentId = '';
        S.doc = null;
        S.form = null;
        S.dirty = false;
        $('charForm').hidden = true;
        $('charEditorEmpty').hidden = false;
        return loadList();
      }).catch(function (e) {
        toast('删除失败：' + (e.message || e), true);
      }).then(function () {
        S.busy = false;
      });
    });
  }

  /* ================= 选择角色 ================= */
  function selectChar(id) {
    if (S.dirty && !confirm('当前角色有未保存的修改，确定切换吗？')) return;
    S.currentId = id;
    renderList();
    $('charEditorEmpty').hidden = true;
    $('charForm').hidden = false;
    $('charForm').innerHTML = '<div class="editor-empty">加载中…</div>';
    call('getChar', { id: id }).then(function (doc) {
      S.doc = doc;
      S.form = docToForm(doc);
      S.dirty = false;
      renderForm();
    }).catch(function (e) {
      $('charForm').innerHTML = '<div class="editor-empty">加载失败：' + esc(e.message || e) + '</div>';
    });
  }

  function newChar() {
    if (S.dirty && !confirm('当前角色有未保存的修改，确定新建吗？')) return;
    S.currentId = '';
    S.doc = null;
    S.form = emptyForm('');
    S.dirty = true;
    renderList();
    renderForm();
    updateDirty();
    $('charForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ================= 生命周期 ================= */
  function onShow() {
    if (!connected()) {
      $('charListEmpty').textContent = '请先点右上角「连接云存储」';
      if (!S.token) showGate('先连接云存储，再输入口令');
      return;
    }
    if (!S.token) {
      try { S.token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
    }
    if (!S.token) { showGate(); return; }
    hideGate();
    if (!S.listLoaded) loadList();
  }

  // 供「图片上传」页复用：拿到角色下拉数据 / 直接写图片字段
  function fetchChars() {
    if (!S.token) return Promise.reject(new Error('请先在「角色词条」页输入口令登录'));
    return call('listChars').then(function (list) {
      S.list = list || [];
      S.listLoaded = true;
      return S.list;
    });
  }

  function bindImages(id, fields) {
    if (!S.token) return Promise.reject(new Error('请先在「角色词条」页输入口令登录'));
    return call('saveChar', { id: id, patch: fields });
  }

  window.CharEditor = {
    onShow: onShow,
    fetchChars: fetchChars,
    bindImages: bindImages,
    hasToken: function () { return !!S.token; }
  };

  /* ================= 绑定固定控件 ================= */
  function bootstrap() {
    if (!$('btnLogin')) return;
    $('btnLogin').addEventListener('click', login);
    $('adminPwd').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') login();
    });
    $('btnReloadChars').addEventListener('click', function () {
      if (!S.token) { showGate(); return; }
      S.listLoaded = false;
      loadList();
    });
    $('btnNewChar').addEventListener('click', function () {
      if (!S.token) { showGate(); return; }
      newChar();
    });
    $('charSearch').addEventListener('input', renderList);
    $('charList').addEventListener('click', function (e) {
      var item = e.target.closest('.char-item');
      if (item) selectChar(item.getAttribute('data-id'));
    });
    if (window.ADMIN) {
      window.ADMIN.onConnect(function () {
        if (S.token) { hideGate(); loadList(); }
        else if (!$('pane-chars').hidden) showGate();
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
