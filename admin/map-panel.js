/* admin/map-panel.js — 互动地图管理页签：资源类型 / 点位 / 区域
 * 注：2026-12-12 小程序地图已换成本地数据包架构（pkg-data/data），
 *     以下字段仍按原契约由后台维护，但暂未接入新地图渲染。
 *   - 小程序要 regions/layers/markers 三路都有数据才用云端，否则整体降级示意；
 *   - 图层 _id === layerId，marker.layerId 与之匹配；
 *   - regions/markers 仅 published 会被读取，version 需与小程序一致。
 */
(function () {
  'use strict';
  var A = window.ADMIN;
  var root = document.getElementById('pane-map');
  if (!A || !A.api || !root) return;
  var esc = A.esc || function (s) { return String(s == null ? '' : s) };
  function $(id) { return document.getElementById(id) }
  function msg(t, ok) {
    var el = $('mapMsg');
    if (!el) return;
    el.textContent = t || '';
    el.className = 'ops-msg ' + (ok === false ? 'err' : 'ok');
  }
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0 }
  function val(v) { return esc(v == null ? '' : v) }

  /* 图标预览：cloud:// fileID 先换临时链接，其它地址直接给 <img> */
  function updateIconPreview(imgId, src) {
    var el = $(imgId);
    if (!el) return;
    src = String(src || '').trim();
    if (!src) { el.style.display = 'none'; el.removeAttribute('src'); return; }
    el.style.display = '';
    if (src.indexOf('cloud://') !== 0) { el.src = src; return; }
    var app = A.getApp && A.getApp();
    if (!app || !app.getTempFileURL) { el.style.display = 'none'; return; }
    app.getTempFileURL({ fileList: [src] }).then(function (r) {
      var f = r && r.fileList && r.fileList[0];
      if (f && f.tempFileURL) el.src = f.tempFileURL;
      else el.style.display = 'none';
    }).catch(function () { el.style.display = 'none' });
  }
  function uploadIcon(act) {
    var isLayer = act === 'uploadLayerIcon';
    var isBatch = act === 'uploadBatchIcon';
    var fileEl = $(isLayer ? 'mapLayerIconFile' : (isBatch ? 'mapBatchIconFile' : 'mapMarkerIconFile'));
    var inputEl = $(isLayer ? 'mapLayerIcon' : (isBatch ? 'mapBatchIcon' : 'mapMarkerIcon'));
    var previewId = isLayer ? 'mapLayerIconPreview' : (isBatch ? 'mapBatchIconPreview' : 'mapMarkerIconPreview');
    if (!fileEl || !fileEl.files || !fileEl.files[0]) { msg('请先选择图片文件', false); return; }
    var app = A.getApp && A.getApp();
    if (!app || !app.uploadFile) { msg('尚未连接接口，无法上传', false); return; }
    var f = fileEl.files[0];
    var ext = (/\.([a-z0-9]+)$/i.exec(f.name) || [])[1];
    ext = String(ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'png';
    // admin-api 的 upload 只允许 images/ 前缀，路径里不要出现 .. 或中文
    var cloudPath = 'images/map/icons/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    msg('正在上传图标…');
    app.uploadFile({ cloudPath: cloudPath, filePath: f }).then(function (r) {
      var fid = r && r.fileID;
      if (!fid) throw new Error('未返回 fileID');
      if (inputEl) inputEl.value = fid;
      updateIconPreview(previewId, fid);
      msg(isBatch ? '图标已上传，点「批量新增」后生效' : '图标已上传，保存后生效');
    }).catch(function (err) { msg('上传失败：' + ((err && err.message) || err), false) });
  }

  var TABS = [
    { k: 'layers', label: '资源类型' },
    { k: 'markers', label: '点位' },
    { k: 'regions', label: '区域' }
  ];
  var S = {
    tab: 'layers', data: null, formOpen: false, edit: null, createMode: null,
    confirm: null, filterLayer: '', filterRegion: '', q: '',
    // 地图开关是独立隔离通道：单独拉取、单独渲染，失败不影响点位数据管理
    mapSwitch: null, switchConfirm: null, switchBusy: false
  };

  root.innerHTML =
    '<section class="glass panel ops-panel">' +
      '<div class="panel-title">互动地图 <span class="ops-sub">资源类型自主添加 · 点位数量自由编辑 · 写操作按人留痕</span></div>' +
      '<div id="mapSwitchBox"></div>' +
      '<div class="ops-cards" id="mapCards"></div>' +
      '<div id="mapBoot"></div>' +
      '<div class="ops-tabs" id="mapTabs"></div>' +
      '<div class="ops-msg" id="mapMsg"></div>' +
      '<div id="mapBody"></div>' +
    '</section>';

  function layerOptions(selected, withAll) {
    var d = S.data || { layers: [] };
    var h = withAll ? '<option value="">全部类型</option>' : '';
    d.layers.forEach(function (l) {
      var id = l.layerId || l._id;
      h += '<option value="' + val(id) + '"' + (id === selected ? ' selected' : '') + '>' + val(l.name) + '</option>';
    });
    return h;
  }
  function regionOptions(selected, withAll) {
    var d = S.data || { regions: [] };
    var h = withAll ? '<option value="">全部区域</option>' : '';
    d.regions.forEach(function (r) {
      var id = r.regionId || r._id;
      h += '<option value="' + val(id) + '"' + (id === selected ? ' selected' : '') + '>' + val(r.name) + '</option>';
    });
    return h;
  }
  function statusTag(s) {
    var cls = s === 'published' ? 'ok' : (s === 'deprecated' || s === 'archived' ? 'err' : 'warn');
    var txt = s === 'published' ? '已发布' : (s === 'draft' ? '草稿' : '已下架');
    return '<span class="ops-tag ' + cls + '">' + txt + '</span>';
  }

  function fmtSwitchTime(v) {
    if (!v) return '';
    try {
      if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
      if (typeof v === 'object' && (v.$date || v.value)) return String(v.$date || v.value).slice(0, 19).replace('T', ' ');
      return String(v).slice(0, 19).replace('T', ' ');
    } catch (e) { return '' }
  }

  /* ---------------- 互动地图开关（独立隔离区块） ----------------
   * 数据在独立集合 map_config/switch，与 config / 点位 / 角色完全分开；
   * 读取失败一律按「开启」显示（fail-open），避免后台误判成维护中；
   * 关闭需二次确认，因为会影响带 map-gate 的新版小程序。
   * 本区块单独拉取、单独渲染，不参与 opsMapData 的表格状态机。
   */
  function renderSwitch() {
    var el = $('mapSwitchBox');
    if (!el) return;
    var DEFAULT_NOTICE = '互动地图正在维护中，请稍后再来~';
    var sw = S.mapSwitch || { enabled: true, notice: DEFAULT_NOTICE, exists: false, updatedBy: '' };
    var on = sw.enabled !== false;
    var notice = S.switchNoticeDraft != null ? S.switchNoticeDraft : (sw.notice || DEFAULT_NOTICE);
    var busy = S.switchBusy;
    var stamp = fmtSwitchTime(sw.updatedAt);

    el.innerHTML =
      '<div class="ops-block" style="margin-bottom:14px;border-color:' + (on ? 'rgba(90,230,255,.45)' : 'rgba(251,191,36,.6)') + '">' +
        '<div class="ops-h" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '互动地图开关' +
          '<span class="ops-tag ' + (on ? 'ok' : 'warn') + '">' + (on ? '已开启 · 可正常使用' : '已关闭 · 维护中') + '</span>' +
          (sw.exists ? '' : '<span class="ops-tag">尚未初始化（默认放行）</span>') +
        '</div>' +
        '<div style="font-size:12px;color:var(--text);line-height:1.8;margin:8px 0 10px">' +
          '开启时小程序正常进入互动地图；关闭后，<b>带开关逻辑的新版小程序</b>进入地图会显示「正在维护中」。' +
          '<br><span style="color:var(--caption)">隔离说明：开关存放于独立集合 <code>map_config/switch</code>，' +
          '不改动 config、点位等任何现有数据；读取失败一律按「开启」处理，不会误关地图。' +
          '<b>当前线上正式版小程序不含开关读取逻辑，本开关对它不生效</b>，需发布新版小程序后才生效。</span>' +
        '</div>' +
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
          '<label style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--text);flex:1;min-width:280px">' +
            '维护提示文案' +
            '<input class="ops-input" id="mapSwitchNotice" maxlength="120" style="flex:1" value="' + val(notice) + '" placeholder="互动地图正在维护中，请稍后再来~">' +
          '</label>' +
        '</div>' +
        (S.switchConfirm === 'off'
          ? '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px;border-radius:8px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.4)">' +
              '<span style="font-size:12px;color:var(--text)">确认关闭互动地图？新版小程序将显示维护页（当前正式版不受影响）。</span>' +
              '<button class="ops-btn danger" data-act="switch:confirmOff"' + (busy ? ' disabled' : '') + '>确认关闭</button>' +
              '<button class="ops-btn ghost" data-act="switch:cancel">取消</button>' +
            '</div>'
          : '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
              '<button class="ops-btn' + (on ? ' danger' : '') + '" data-act="' + (on ? 'switch:askOff' : 'switch:on') + '"' + (busy ? ' disabled' : '') + '>' +
                (on ? '关闭互动地图' : '开启互动地图') + '</button>' +
              '<button class="ops-btn ghost" data-act="switch:saveNotice"' + (busy ? ' disabled' : '') + '>仅保存文案</button>' +
              '<span style="font-size:11px;color:var(--caption)">最近操作：' + val(sw.updatedBy || '—') + (stamp ? ' · ' + val(stamp) : '') + '</span>' +
            '</div>') +
      '</div>';
  }

  function renderCards() {
    var d = S.data || {};
    var c = d.counts || {};
    var items = [
      ['地图区域', c.regions || 0], ['资源类型', c.layers || 0],
      ['点位总数', c.markers || 0], ['已发布点位', c.published || 0]
    ];
    $('mapCards').innerHTML = items.map(function (it) {
      return '<div class="ops-card"><b>' + it[1] + '</b><span>' + it[0] + '</span></div>';
    }).join('');
  }

  function renderBoot() {
    var d = S.data || {};
    var el = $('mapBoot');
    if (!el) return;
    var c = d.counts || {};
    if (d.needsBootstrap) {
      el.innerHTML =
        '<div class="ops-block" style="margin-bottom:12px;border-color:rgba(251,191,36,.4)">' +
          '<div class="ops-h">尚未初始化</div>' +
          '<div style="font-size:12px;color:var(--text);line-height:1.7;margin-bottom:10px">' +
            '小程序需要「区域 + 资源类型 + 点位」三路都有数据才会使用云端内容，否则会一直显示示意数据。' +
            '点下面的按钮一键创建默认区域和 4 个示例资源类型，之后就能直接加点位。' +
          '</div>' +
          '<button class="ops-btn" data-act="bootstrap">一键初始化基础区域与示例类型</button>' +
        '</div>';
      return;
    }
    // 初始化完成但还没有已发布点位：小程序仍会整体降级为示意数据，必须给出明确下一步
    if (!c.published) {
      el.innerHTML =
        '<div class="ops-block" style="margin-bottom:12px;border-color:rgba(251,191,36,.4)">' +
          '<div class="ops-h">小程序当前仍显示示意数据</div>' +
          '<div style="font-size:12px;color:var(--text);line-height:1.7;margin-bottom:10px">' +
            '已有 ' + (c.regions || 0) + ' 个区域、' + (c.layers || 0) + ' 个资源类型，但<b>已发布点位为 0</b>。' +
            '小程序要求「区域 + 资源类型 + 点位」三路都有数据才会使用后台内容，缺任意一路都会整体降级；' +
            '空的资源类型也不会出现在侧边栏里（物资项由点位名称生成，并按同名归组）。' +
            '请在「点位」页签至少添加 1 个状态为「已发布」的点位，然后重新进入小程序地图页即可生效。' +
          '</div>' +
          '<button class="ops-btn" data-act="tab:markers">去添加点位</button>' +
        '</div>';
      return;
    }
    el.innerHTML = '';
  }

  function renderTabs() {
    $('mapTabs').innerHTML = TABS.map(function (t) {
      return '<button class="ops-tab' + (S.tab === t.k ? ' active' : '') +
        '" data-act="tab:' + t.k + '">' + t.label + '</button>';
    }).join('');
  }

  function delButtons(kind, id) {
    var key = kind + ':' + id;
    if (S.confirm === key) {
      return '<button class="ops-btn danger" data-act="doDel" data-kind="' + kind + '" data-id="' + val(id) + '">确认删除</button> ' +
             '<button class="ops-btn ghost" data-act="cancelDel">取消</button>';
    }
    return '<button class="ops-btn danger" data-act="askDel" data-kind="' + kind + '" data-id="' + val(id) + '">删除</button>';
  }

  /* ---------------- 资源类型 ---------------- */
  function layerForm() {
    var e = S.edit || {};
    var isEdit = !!S.edit;
    return '<form class="ops-form" id="mapLayerForm">' +
      '<label>类型标识（英文/数字，创建后不可改）' +
        '<input class="ops-input" name="layerId" value="' + val(e.layerId || e._id) + '" ' + (isEdit ? 'readonly' : '') + ' placeholder="如 l_ore" required></label>' +
      '<label>类型名称<input class="ops-input" name="name" value="' + val(e.name) + '" placeholder="如 矿石" required></label>' +
      '<label>字符图标（图片加载失败时兜底）<input class="ops-input" name="icon" value="' + val(e.icon || '✦') + '" maxlength="8"></label>' +
      '<label>颜色（#RRGGBB）<input class="ops-input" name="color" value="' + val(e.color || '#7BD3FF') + '" placeholder="#7BD3FF"></label>' +
      '<label class="full">图标图片（留空自动用内置图标；可填 cloud:// fileID、https:// 或 /images/…）' +
        '<input class="ops-input" name="iconImage" id="mapLayerIcon" value="' + val(e.iconImage) + '" placeholder="cloud://… 或 https://… 或 /images/map/xxx.png"></label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<img id="mapLayerIconPreview" alt="图标预览" style="width:48px;height:48px;border-radius:10px;border:1px solid var(--line);object-fit:contain;background:rgba(255,255,255,.06);display:none">' +
        '<input type="file" id="mapLayerIconFile" accept="image/*" class="ops-input" style="width:190px;padding:6px">' +
        '<button class="ops-btn ghost" type="button" data-act="uploadLayerIcon">上传图片</button>' +
        '<span style="font-size:11px;color:var(--caption)">建议透明底正方形 PNG，≤200KB；上传后自动填入 cloud:// 地址</span>' +
      '</label>' +
      '<label>排序<input class="ops-input" name="sort" type="number" value="' + val(e.sort || 0) + '"></label>' +
      '<label style="justify-content:flex-end;flex-direction:row;align-items:center;gap:6px">' +
        '<input type="checkbox" name="defaultVisible" ' + (e.defaultVisible === false ? '' : 'checked') + '> 默认显示</label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center">' +
        '<button class="ops-btn" type="submit">' + (isEdit ? '保存修改' : '添加类型') + '</button>' +
        '<button class="ops-btn ghost" type="button" data-act="form:close">取消</button>' +
        '<span style="font-size:11px;color:var(--caption)">类型标识同时作为图层 ID，点位靠它归类到物资筛选侧边栏</span>' +
      '</label>' +
    '</form>';
  }
  function renderLayers() {
    var d = S.data;
    var counts = {};
    (d.markers || []).forEach(function (m) {
      if (m.status === 'deprecated') return;
      counts[m.layerId] = (counts[m.layerId] || 0) + 1;
    });
    var rows = (d.layers || []).map(function (l) {
      var id = l.layerId || l._id;
      return '<tr>' +
        '<td>' + val(id) + '</td>' +
        '<td><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + val(l.color || '#7BD3FF') + ';margin-right:6px"></span>' +
          (l.iconImage ? '<span class="ops-tag ok">图片</span> ' : val(l.icon) + ' ') + val(l.name) + '</td>' +
        '<td>' + (l.defaultVisible === false ? '否' : '是') + '</td>' +
        '<td>' + val(l.sort || 0) + '</td>' +
        '<td>' + (counts[id] || 0) + '</td>' +
        '<td><button class="ops-btn ghost" data-act="editLayer" data-id="' + val(id) + '">编辑</button> ' + delButtons('layer', id) + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="ops-toolbar">' +
        '<button class="ops-btn" data-act="form:open">＋ 新增资源类型</button>' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">共 ' + (d.layers || []).length + ' 类，名称可随时改</span>' +
      '</div>' +
      (S.formOpen ? layerForm() : '') +
      (rows ? '<table class="ops-table"><thead><tr><th>标识</th><th>名称</th><th>默认显示</th><th>排序</th><th>点位数</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>'
            : '<div class="ops-empty">还没有资源类型，点「＋ 新增资源类型」开始，或用上方一键初始化</div>');
  }

  /* ---------------- 点位 ---------------- */
  function markerForm() {
    var e = S.edit || {};
    var isEdit = !!S.edit;
    var d = S.data;
    var defRegion = e.regionId || ((d.regions[0] || {}).regionId) || 'main';
    var defLayer = e.layerId || ((d.layers[0] || {}).layerId) || '';
    var defVersion = e.version || d.defaultVersion || '预约阶段';
    return '<form class="ops-form" id="mapMarkerForm">' +
      (isEdit ? '<input type="hidden" name="id" value="' + val(e._id) + '">' : '') +
      '<label>点位名称<input class="ops-input" name="title" value="' + val(e.title) + '" placeholder="如 星屑矿脉" required></label>' +
      '<label>资源类型<select class="ops-select" name="layerId">' + layerOptions(defLayer, false) + '</select></label>' +
      '<label>所属区域<select class="ops-select" name="regionId">' + regionOptions(defRegion, false) + '</select></label>' +
      '<label>X 坐标<input class="ops-input" name="x" type="number" step="1" value="' + val(e.x || 0) + '"></label>' +
      '<label>Y 坐标<input class="ops-input" name="y" type="number" step="1" value="' + val(e.y || 0) + '"></label>' +
      '<label>状态<select class="ops-select" name="status">' +
        '<option value="published"' + (e.status !== 'draft' && e.status !== 'deprecated' ? ' selected' : '') + '>已发布</option>' +
        '<option value="draft"' + (e.status === 'draft' ? ' selected' : '') + '>草稿（小程序不显示）</option>' +
      '</select></label>' +
      '<label>版本<input class="ops-input" name="version" value="' + val(defVersion) + '"></label>' +
      '<label style="justify-content:flex-end;flex-direction:row;align-items:center;gap:6px">' +
        '<input type="checkbox" name="isSpoiler" ' + (e.isSpoiler ? 'checked' : '') + '> 剧透点位</label>' +
      '<label class="full">描述<textarea class="ops-area" name="desc" placeholder="可选，展示在点位详情里">' + val(e.desc) + '</textarea></label>' +
      '<label class="full">点位图标图片（可选，留空自动用所属资源类型的图标）' +
        '<input class="ops-input" name="iconImage" id="mapMarkerIcon" value="' + val(e.iconImage) + '" placeholder="cloud://… 或 https://… 或 /images/map/xxx.png"></label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<img id="mapMarkerIconPreview" alt="图标预览" style="width:48px;height:48px;border-radius:10px;border:1px solid var(--line);object-fit:contain;background:rgba(255,255,255,.06);display:none">' +
        '<input type="file" id="mapMarkerIconFile" accept="image/*" class="ops-input" style="width:190px;padding:6px">' +
        '<button class="ops-btn ghost" type="button" data-act="uploadMarkerIcon">上传图片</button>' +
        '<span style="font-size:11px;color:var(--caption)">单个点位可覆盖类型图标，一般留空即可</span>' +
      '</label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<button class="ops-btn" type="submit">' + (isEdit ? '保存修改' : '生成点位') + '</button>' +
        (isEdit ? '' : '<button class="ops-btn ghost" type="button" data-act="mode:back">改选生成方式</button>') +
        '<button class="ops-btn ghost" type="button" data-act="form:close">取消</button>' +
        '<span style="font-size:11px;color:var(--caption)">坐标范围 0–512（区域设了「坐标基准」则为 0–基准值）；版本需与小程序一致</span>' +
      '</label>' +
    '</form>';
  }
  /* 生成方式选择：单个 / 批量合并为同一个「＋ 生成点位」入口 */
  function createChooser() {
    return '<div class="ops-block" id="mapCreateChooser" style="margin-bottom:12px">' +
      '<div class="ops-h">选择生成方式</div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0">' +
        '<button class="ops-btn" type="button" data-act="mode:single">单个生成</button>' +
        '<button class="ops-btn ghost" type="button" data-act="mode:batch">批量生成</button>' +
        '<button class="ops-btn ghost" type="button" data-act="form:close">取消</button>' +
      '</div>' +
      '<div style="font-size:11px;color:var(--caption);line-height:1.7">' +
        '单个生成：一次创建 1 个点位，可填写名称、坐标、描述、状态、图标等完整信息。<br>' +
        '批量生成：先自行编辑要生成的数量（1–50），可给整批点位统一配图，生成后再逐个改名 / 改坐标。' +
      '</div>' +
    '</div>';
  }
  /* 批量生成表单：仅在选「批量生成」后展开，数量可编辑 */
  function batchForm() {
    return '<form class="ops-form" id="mapBatchForm">' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<span style="font-size:12px;color:var(--text)">生成方式：<b>批量生成</b></span>' +
        '<button class="ops-btn ghost" type="button" data-act="mode:back">改选生成方式</button>' +
      '</label>' +
      '<label>资源类型<select class="ops-select" name="layerId">' + layerOptions('', false) + '</select></label>' +
      '<label>生成数量（1–50，可自行编辑）' +
        '<input class="ops-input" name="count" type="number" min="1" max="50" value="5" title="一次生成 1–50 个"></label>' +
      '<label class="full">这批点位统一图标（可选，留空用所属类型的图标）' +
        '<input class="ops-input" name="iconImage" id="mapBatchIcon" placeholder="cloud://… / https://… / /images/map/xxx.png"></label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<img id="mapBatchIconPreview" alt="批量图标预览" style="width:40px;height:40px;border-radius:8px;border:1px solid var(--line);object-fit:contain;background:rgba(255,255,255,.06);display:none">' +
        '<input type="file" id="mapBatchIconFile" accept="image/*" class="ops-input" style="width:170px;padding:6px">' +
        '<button class="ops-btn ghost" type="button" data-act="uploadBatchIcon">上传图片</button>' +
        '<span style="font-size:11px;color:var(--caption)">建议透明底正方形 PNG，≤200KB</span>' +
      '</label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<button class="ops-btn" type="submit">批量生成</button>' +
        '<button class="ops-btn ghost" type="button" data-act="form:close">取消</button>' +
        '<span style="font-size:11px;color:var(--caption)">生成后逐个改名 / 改坐标即可，单次最多 50 个</span>' +
      '</label>' +
    '</form>';
  }
  function markerRows() {
    var d = S.data;
    var layerName = {};
    (d.layers || []).forEach(function (l) { layerName[l.layerId || l._id] = l.name });
    var list = (d.markers || []).filter(function (m) {
      if (S.filterLayer && m.layerId !== S.filterLayer) return false;
      if (S.filterRegion && m.regionId !== S.filterRegion) return false;
      if (S.q && (String(m.title || '') + String(m.desc || '')).indexOf(S.q) < 0) return false;
      return true;
    });
    S._filtered = list.length;
    return list.map(function (m) {
      return '<tr>' +
        '<td>' + val(m.title) +
          (m.iconImage ? ' <span class="ops-tag ok">图</span>' : '') +
          (m.isSpoiler ? ' <span class="ops-tag warn">剧透</span>' : '') + '</td>' +
        '<td>' + val(layerName[m.layerId] || m.layerId) + '</td>' +
        '<td>' + val(m.regionId) + '</td>' +
        '<td>' + val(m.x) + ', ' + val(m.y) + '</td>' +
        '<td>' + statusTag(m.status) + '</td>' +
        '<td>' + val(m.version || '-') + '</td>' +
        '<td><button class="ops-btn ghost" data-act="editMarker" data-id="' + val(m._id) + '">编辑</button> ' +
          (m.status === 'deprecated' ? '<span class="ops-tag">已下架</span>' : delButtons('marker', m._id)) + '</td>' +
      '</tr>';
    }).join('');
  }
  function renderMarkers() {
    var d = S.data;
    var rows = markerRows();
    // 单个 / 批量共用「＋ 生成点位」入口：先选模式，再展开对应表单；编辑已有点位直接进单表单
    var createBlock = '';
    if (S.edit) createBlock = markerForm();
    else if (!S.formOpen) createBlock = '';
    else if (S.createMode === 'choose') createBlock = createChooser();
    else if (S.createMode === 'batch') createBlock = batchForm();
    else createBlock = markerForm();
    return '<div class="ops-toolbar">' +
        '<button class="ops-btn" data-act="form:open">＋ 生成点位</button>' +
        '<select class="ops-select" id="mapFilterLayer"><option value="">全部类型</option>' + layerOptions(S.filterLayer, false) + '</select>' +
        '<select class="ops-select" id="mapFilterRegion">' + regionOptions(S.filterRegion, true) + '</select>' +
        '<input class="ops-input" id="mapQ" placeholder="搜索名称/描述" value="' + val(S.q) + '" style="width:160px">' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">筛选出 <span id="mapFiltered">' + (S._filtered || 0) + '</span> / ' + (d.markers || []).length + ' 个</span>' +
      '</div>' +
      createBlock +
      '<table class="ops-table" id="mapMarkerTable"><thead><tr><th>名称</th><th>类型</th><th>区域</th><th>坐标</th><th>状态</th><th>版本</th><th>操作</th></tr></thead>' +
        '<tbody id="mapMarkerRows">' + rows + '</tbody></table>' +
      (rows ? '' : '<div class="ops-empty">没有符合条件的点位，点「＋ 新增点位」或用上方批量新增</div>');
  }

  /* ---------------- 区域 ---------------- */
  function regionForm() {
    var e = S.edit || {};
    var isEdit = !!S.edit;
    var d = S.data;
    return '<form class="ops-form" id="mapRegionForm">' +
      '<label>区域标识<input class="ops-input" name="regionId" value="' + val(e.regionId || e._id) + '" ' + (isEdit ? 'readonly' : '') + ' placeholder="如 main" required></label>' +
      '<label>区域名称<input class="ops-input" name="name" value="' + val(e.name) + '" placeholder="如 初始之地" required></label>' +
      '<label>版本<input class="ops-input" name="version" value="' + val(e.version || d.defaultVersion || '预约阶段') + '"></label>' +
      '<label>坐标基准（0 = 用 0–512）<input class="ops-input" name="sourceWorldSize" type="number" min="0" value="' + val(e.sourceWorldSize || 0) + '"></label>' +
      '<label>底图 fileID / 路径<input class="ops-input" name="image" value="' + val(e.image) + '" placeholder="可留空，用示意网格"></label>' +
      '<label>状态<select class="ops-select" name="status">' +
        '<option value="published"' + (e.status !== 'draft' && e.status !== 'archived' ? ' selected' : '') + '>已发布</option>' +
        '<option value="draft"' + (e.status === 'draft' ? ' selected' : '') + '>草稿</option>' +
      '</select></label>' +
      '<label>排序<input class="ops-input" name="sort" type="number" value="' + val(e.sort || 0) + '"></label>' +
      '<label class="full" style="flex-direction:row;gap:8px;align-items:center">' +
        '<button class="ops-btn" type="submit">' + (isEdit ? '保存修改' : '添加区域') + '</button>' +
        '<button class="ops-btn ghost" type="button" data-act="form:close">取消</button>' +
        '<span style="font-size:11px;color:var(--caption)">版本必须与小程序 CONFIG.GAME_VERSION 一致，否则小程序读不到该区域</span>' +
      '</label>' +
    '</form>';
  }
  function renderRegions() {
    var d = S.data;
    var rows = (d.regions || []).map(function (r) {
      var id = r.regionId || r._id;
      return '<tr>' +
        '<td>' + val(id) + '</td>' +
        '<td>' + val(r.name) + '</td>' +
        '<td>' + val(r.version || '-') + '</td>' +
        '<td>' + (num(r.sourceWorldSize) > 0 ? val(r.sourceWorldSize) + ' px' : '0–512') + '</td>' +
        '<td>' + statusTag(r.status) + '</td>' +
        '<td>' + val(r.image ? cut(r.image, 28) : '示意网格') + '</td>' +
        '<td><button class="ops-btn ghost" data-act="editRegion" data-id="' + val(id) + '">编辑</button> ' + delButtons('region', id) + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="ops-toolbar">' +
        '<button class="ops-btn" data-act="form:open">＋ 新增区域</button>' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">至少要有一个「已发布」区域，小程序才会使用云端地图</span>' +
      '</div>' +
      (S.formOpen ? regionForm() : '') +
      (rows ? '<table class="ops-table"><thead><tr><th>标识</th><th>名称</th><th>版本</th><th>坐标基准</th><th>状态</th><th>底图</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>'
            : '<div class="ops-empty">还没有区域，点「一键初始化」或「＋ 新增区域」</div>');
  }

  function render() {
    // 开关先渲染：即使点位数据加载失败，开关区块也要可见、可操作（隔离通道）
    renderSwitch();
    if (!S.data) return;
    renderCards();
    renderBoot();
    renderTabs();
    $('mapBody').innerHTML = S.tab === 'layers' ? renderLayers()
      : (S.tab === 'markers' ? renderMarkers() : renderRegions());
    if (S.formOpen) {
      var src = (S.edit && S.edit.iconImage) || '';
      if (S.tab === 'layers') updateIconPreview('mapLayerIconPreview', src);
      if (S.tab === 'markers') {
        updateIconPreview('mapMarkerIconPreview', src);
        updateIconPreview('mapBatchIconPreview', src);
      }
    }
  }
  function refresh() {
    // 开关独立拉取：失败只影响开关区块，绝不影响点位/类型/区域表格
    A.api('opsMapSwitchGet').then(function (sw) { S.mapSwitch = sw; renderSwitch(); })
      .catch(function () { S.mapSwitch = null; renderSwitch(); });
    return A.api('opsMapData').then(function (d) { S.data = d; render(); return d })
      .catch(function (err) { msg((err && err.message) || err, false) });
  }

  /* ---------------- 事件 ---------------- */
  root.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) return;
    var act = t.getAttribute('data-act') || '';
    var id = t.getAttribute('data-id') || '';
    var kind = t.getAttribute('data-kind') || '';
    var d = S.data || { layers: [], markers: [], regions: [] };

    // ---- 互动地图开关（独立隔离，不进入点位状态机） ----
    if (act === 'switch:askOff') { S.switchConfirm = 'off'; renderSwitch(); return; }
    if (act === 'switch:cancel') { S.switchConfirm = null; renderSwitch(); return; }
    if (act === 'switch:on' || act === 'switch:confirmOff' || act === 'switch:saveNotice') {
      var swEnabled = act === 'switch:saveNotice'
        ? ((S.mapSwitch && S.mapSwitch.enabled) !== false)
        : (act === 'switch:on');
      var noticeEl = $('mapSwitchNotice');
      var swNotice = S.switchNoticeDraft != null ? S.switchNoticeDraft : (noticeEl ? noticeEl.value.trim() : '');
      S.switchConfirm = null;
      S.switchBusy = true;
      renderSwitch();
      A.api('opsMapSwitchSet', { enabled: swEnabled, notice: swNotice })
        .then(function () {
          // A.api 只返回 data（msg 已被 apiCall 剥掉），这里按操作类型自行生成提示，
          // 确保管理员能看到本次操作的影响范围（正式版不受影响）。
          msg(act === 'switch:saveNotice'
            ? '维护提示文案已保存'
            : (swEnabled ? '互动地图已开启'
              : '互动地图已关闭（新版小程序将显示维护中；当前正式版不受影响）'));
          S.switchNoticeDraft = null;
          return A.api('opsMapSwitchGet');
        })
        .then(function (sw) { S.mapSwitch = sw; S.switchBusy = false; renderSwitch(); })
        .catch(function (err) { S.switchBusy = false; renderSwitch(); msg((err && err.message) || err, false) });
      return;
    }

    if (act.indexOf('tab:') === 0) {
      S.tab = act.slice(4); S.formOpen = false; S.edit = null; S.createMode = null;
      S.confirm = null; S.switchConfirm = null; render(); return;
    }
    if (act === 'form:open') {
      S.edit = null; S.formOpen = true;
      S.createMode = (S.tab === 'markers') ? 'choose' : null;
      render(); return;
    }
    if (act === 'form:close') { S.edit = null; S.formOpen = false; S.createMode = null; render(); return; }
    if (act === 'mode:single') { S.edit = null; S.createMode = 'single'; render(); return; }
    if (act === 'mode:batch') { S.edit = null; S.createMode = 'batch'; render(); return; }
    if (act === 'mode:back') { S.edit = null; S.createMode = 'choose'; render(); return; }
    if (act === 'bootstrap') {
      A.api('opsMapBootstrap').then(function () { msg('已初始化基础区域与示例资源类型'); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (act === 'uploadLayerIcon' || act === 'uploadMarkerIcon' || act === 'uploadBatchIcon') { uploadIcon(act); return; }
    if (act === 'editLayer') {
      S.edit = (d.layers || []).filter(function (x) { return (x.layerId || x._id) === id })[0] || null;
      S.formOpen = true; S.createMode = null; render(); return;
    }
    if (act === 'editRegion') {
      S.edit = (d.regions || []).filter(function (x) { return (x.regionId || x._id) === id })[0] || null;
      S.formOpen = true; S.createMode = null; render(); return;
    }
    if (act === 'editMarker') {
      S.edit = (d.markers || []).filter(function (x) { return x._id === id })[0] || null;
      S.formOpen = true; S.createMode = 'single'; render(); return;
    }
    if (act === 'askDel') { S.confirm = kind + ':' + id; render(); return; }
    if (act === 'cancelDel') { S.confirm = null; render(); return; }
    if (act === 'doDel') {
      var apiName = kind === 'layer' ? 'opsMapLayerRemove' : (kind === 'marker' ? 'opsMapMarkerRemove' : 'opsMapRegionRemove');
      var payload = kind === 'marker' ? { id: id } : (kind === 'layer' ? { layerId: id } : { regionId: id });
      A.api(apiName, payload).then(function (r) {
        S.confirm = null;
        var tail = r && r.usedCount ? '（该类型下还有 ' + r.usedCount + ' 个已发布点位，会归入「其它」组，建议先改类型）' : '';
        msg((kind === 'marker' ? '点位已下架' : kind === 'layer' ? '资源类型已删除' : '区域已归档') + tail);
        return refresh();
      }).catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
  });

  root.addEventListener('change', function (e) {
    if (e.target.id === 'mapFilterLayer') { S.filterLayer = e.target.value; render(); }
    if (e.target.id === 'mapFilterRegion') { S.filterRegion = e.target.value; render(); }
  });
  root.addEventListener('input', function (e) {
    // 维护文案草稿：renderSwitch 重绘时不丢正在输入的内容
    if (e.target.id === 'mapSwitchNotice') { S.switchNoticeDraft = e.target.value; return; }
    if (e.target.id === 'mapLayerIcon' || e.target.id === 'mapMarkerIcon' || e.target.id === 'mapBatchIcon') {
      updateIconPreview(e.target.id === 'mapLayerIcon' ? 'mapLayerIconPreview'
        : (e.target.id === 'mapBatchIcon' ? 'mapBatchIconPreview' : 'mapMarkerIconPreview'), e.target.value);
      return;
    }
    if (e.target.id === 'mapQ') {
      S.q = e.target.value.trim();
      // 只替换表格内容，不动输入框与展开中的表单，避免光标丢失 / 表单被清空
      var tbody = $('mapMarkerRows');
      if (tbody) tbody.innerHTML = markerRows();
      var cnt = $('mapFiltered');
      if (cnt) cnt.textContent = String(S._filtered || 0);
    }
  });

  root.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, d = f.elements;
    if (f.id === 'mapLayerForm') {
      A.api('opsMapLayerSave', {
        layerId: d.layerId.value.trim(), name: d.name.value.trim(),
        icon: d.icon.value.trim(), iconImage: d.iconImage.value.trim(), color: d.color.value.trim(),
        defaultVisible: d.defaultVisible.checked, sort: num(d.sort.value)
      }).then(function () { msg('资源类型已保存'); S.formOpen = false; S.edit = null; S.createMode = null; return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (f.id === 'mapRegionForm') {
      A.api('opsMapRegionSave', {
        regionId: d.regionId.value.trim(), name: d.name.value.trim(),
        version: d.version.value.trim(), sourceWorldSize: num(d.sourceWorldSize.value),
        image: d.image.value.trim(), status: d.status.value, sort: num(d.sort.value)
      }).then(function () { msg('区域已保存'); S.formOpen = false; S.edit = null; S.createMode = null; return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (f.id === 'mapMarkerForm') {
      var payload = {
        id: d.id ? d.id.value : '',
        title: d.title.value.trim(), layerId: d.layerId.value, regionId: d.regionId.value,
        x: num(d.x.value), y: num(d.y.value), desc: d.desc.value.trim(),
        iconImage: d.iconImage.value.trim(),
        status: d.status.value, version: d.version.value.trim(), isSpoiler: d.isSpoiler.checked
      };
      A.api('opsMapMarkerSave', payload)
        .then(function () { msg('点位已保存'); S.formOpen = false; S.edit = null; S.createMode = null; return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (f.id === 'mapBatchForm') {
      A.api('opsMapMarkerBatch', {
        layerId: d.layerId.value, count: num(d.count.value),
        iconImage: d.iconImage.value.trim()
      })
        .then(function (r) {
          msg('已批量新增 ' + ((r && r.added) || 0) + ' 个点位，记得逐个改名');
          S.formOpen = false; S.edit = null; S.createMode = null;
          return refresh();
        })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
  });

  window.MapPanel = { onShow: refresh };
})();
