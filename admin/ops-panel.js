/* admin/ops-panel.js — 运营管理页签：小程序管理员能力的后台统一入口 */
(function () {
  'use strict';
  var A = window.ADMIN;
  var root = document.getElementById('pane-ops');
  if (!A || !A.api || !root) return;
  var esc = A.esc || function (s) { return String(s == null ? '' : s) };
  function $(id) { return document.getElementById(id) }
  function p2(n) { return String(n).padStart(2, '0') }
  function msg(t, ok) {
    var el = $('opsMsg');
    if (!el) return;
    el.textContent = t || '';
    el.className = 'ops-msg ' + (ok === false ? 'err' : 'ok');
  }
  /**
   * 新增兑换码后的订阅推送结果文案。
   * feedback.pushRedeemNotify 返回 stats：
   *   { template, total, success, fail, unauthorized, reason }
   * admin-api 已剥掉 { code, data } 信封；调用层异常时回传 { error } 或 { skipped }。
   * 旧实现只看 success，把「0 人订阅」「模板未配置」「发送失败」一律说成
   * 「已按配置降级」，会让运营误判推送链路坏了。这里按状态如实区分。
   */
  function redeemPushTail(push) {
    if (!push) return '（未返回订阅推送结果）';
    if (push.error) return '，订阅推送失败：' + push.error;
    if (push.skipped) return '（订阅推送未执行）';
    var reason = String(push.reason || '');
    if (reason) {
      // 模板未配置属于「按配置跳过」，与「有订阅但发送失败」是两回事
      if (/未配置|模板ID|subscribeTemplates/i.test(reason)) {
        return '（订阅推送已跳过：未配置订阅消息模板，请联系维护者在云数据库 config 中配置）';
      }
      return '，订阅推送异常：' + reason;
    }
    var total = Number(push.total) || 0;
    var ok = Number(push.success) || 0;
    var bad = Number(push.fail) || 0;
    var expired = Number(push.unauthorized) || 0;
    if (total === 0) {
      return '（当前没有订阅「上新提醒」的用户，本次未发送推送；玩家在小程序内授权后才会收到）';
    }
    if (ok > 0) {
      return '，订阅推送成功 ' + ok + ' 条' +
        (bad > 0 ? '，失败 ' + bad + ' 条' : '') + '（共 ' + total + ' 位订阅用户）';
    }
    if (bad > 0) {
      return '，订阅推送发送失败 ' + bad + ' 条（共 ' + total + ' 位订阅用户' +
        (expired > 0 ? '，其中 ' + expired + ' 人授权已过期/额度用完' : '') + '）';
    }
    return '（订阅推送未发送，共 ' + total + ' 位订阅用户）';
  }
  function fmt(v) {
    if (v == null || v === '' || v === 0) return '-';
    var t = typeof v === 'number' ? v : Date.parse(v);
    if (isNaN(t)) return String(v).slice(0, 24);
    var d = new Date(t);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function dtVal(v) {
    var t = typeof v === 'number' ? v : Date.parse(v);
    if (!t || isNaN(t)) return '';
    var d = new Date(t);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function ts(v) { return v ? new Date(v).getTime() : 0 }
  function tag(text, kind) { return '<span class="ops-tag ' + (kind || '') + '">' + esc(text) + '</span>' }
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s }

  var TABS = [
    { k: 'redeem', label: '兑换码' },
    { k: 'activity', label: '活动' },
    { k: 'feedback', label: '反馈工单' },
    { k: 'submission', label: '玩家投稿' },
    { k: 'gray', label: '灰度名单' },
    { k: 'sync', label: '数据同步' }
  ];

  var S = { tab: 'redeem', formOpen: false, edit: null, showDeleted: false, status: 'pending', data: null, sync: null };

  root.innerHTML =
    '<section class="glass panel ops-panel">' +
      '<div class="panel-title">运营管理 <span class="ops-sub">小程序管理功能已全部迁移到后台 · 写操作按人留痕</span></div>' +
      '<div class="ops-cards" id="opsCards"></div>' +
      '<div class="ops-tabs" id="opsTabs">' +
        TABS.map(function (t) {
          return '<button class="ops-tab' + (t.k === S.tab ? ' active' : '') + '" data-act="tab:' + t.k + '">' + t.label + '</button>';
        }).join('') +
      '</div>' +
      '<div class="ops-msg" id="opsMsg"></div>' +
      '<div id="opsBody"></div>' +
    '</section>';

  function renderCards(ov) {
    if (!ov) return;
    var c = ov.counts || {};
    var items = [
      ['兑换码', c.redeem_codes], ['活动', c.activities], ['反馈工单', c.feedbacks],
      ['玩家投稿', c.submissions], ['小程序管理员', ov.wxAdminCount], ['灰度用户', ov.grayCount],
      ['后台账号', ov.adminAccountCount], ['角色词条', c.characters]
    ];
    $('opsCards').innerHTML = items.map(function (it) {
      return '<div class="ops-card"><b>' + (it[1] || 0) + '</b><span>' + it[0] + '</span></div>';
    }).join('');
  }

  function tabsActive(k) {
    Array.prototype.forEach.call($('opsTabs').querySelectorAll('.ops-tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-act') === 'tab:' + k);
    });
  }

  function table(cols, rows) {
    if (!rows || !rows.length) return '<div class="ops-empty">暂无数据</div>';
    return '<table class="ops-table"><thead><tr>' +
      cols.map(function (c) { return '<th>' + esc(c) + '</th>' }).join('') +
      '</tr></thead><tbody>' +
      rows.map(function (cells) {
        return '<tr>' + cells.map(function (c) { return '<td>' + c + '</td>' }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---------------- 兑换码 ---------------- */
  function renderRedeem(d) {
    var list = (d && d.list) || [];
    var form = S.formOpen ?
      '<form class="ops-form" id="opsRedeemForm">' +
        '<label>码值 *<input class="ops-input" name="code" placeholder="如 GUILUN2026" required></label>' +
        '<label>奖励内容 *<input class="ops-input" name="reward" placeholder="如 体力×100" required></label>' +
        '<label>来源<input class="ops-input" name="source" placeholder="官方直播 / 公众号"></label>' +
        '<label>过期时间<input class="ops-input" name="expire" type="datetime-local"></label>' +
        '<label class="full"><button class="ops-btn" type="submit">添加并推送提醒</button> ' +
          '<button class="ops-btn ghost" type="button" data-act="closeForm">收起</button></label>' +
      '</form>' : '';
    var toolbar =
      '<div class="ops-toolbar">' +
        '<button class="ops-btn ghost" data-act="refresh">刷新</button>' +
        '<button class="ops-btn" data-act="toggleForm">＋ 新增兑换码</button>' +
        '<label style="font-size:11.5px;color:var(--caption);display:flex;align-items:center;gap:5px">' +
          '<input type="checkbox" id="opsShowDeleted" ' + (S.showDeleted ? 'checked' : '') + '>显示已下架</label>' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">共 ' + list.length + ' 条</span>' +
      '</div>';
    var rows = list.map(function (c) {
      var st = c.status === 'deleted' ? tag('已下架', 'err') : (c.expired ? tag('已过期', 'warn') : tag('有效', 'ok'));
      return [
        '<b>' + esc(c.code) + '</b>', esc(c.reward), esc(c.source || '-'),
        c.expireTime ? fmt(c.expireTime) : '长期有效', st,
        c.status === 'deleted' ? '-' : '<button class="ops-btn danger" data-act="redeemDel:' + esc(c._id) + '">下架</button>'
      ];
    });
    return toolbar + form + table(['码值', '奖励', '来源', '过期', '状态', '操作'], rows);
  }

  /* ---------------- 活动 ---------------- */
  function renderActivity(d) {
    var list = (d && d.list) || [];
    var e = S.edit || {};
    var form = S.formOpen ?
      '<form class="ops-form" id="opsActivityForm">' +
        '<label>活动名称 *<input class="ops-input" name="title" value="' + esc(e.title || '') + '" required></label>' +
        '<label>开始时间 *<input class="ops-input" name="start" type="datetime-local" value="' + esc(dtVal(e.startTime)) + '" required></label>' +
        '<label>结束时间 *<input class="ops-input" name="end" type="datetime-local" value="' + esc(dtVal(e.endTime)) + '" required></label>' +
        '<label class="full">说明<textarea class="ops-area" name="desc">' + esc(e.desc || '') + '</textarea></label>' +
        '<label class="full"><button class="ops-btn" type="submit">' + (S.edit ? '保存修改' : '新增活动') + '</button> ' +
          '<button class="ops-btn ghost" type="button" data-act="closeForm">收起</button></label>' +
      '</form>' : '';
    var toolbar =
      '<div class="ops-toolbar">' +
        '<button class="ops-btn ghost" data-act="refresh">刷新</button>' +
        '<button class="ops-btn" data-act="toggleForm">＋ 新增活动</button>' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">共 ' + list.length + ' 条</span>' +
      '</div>';
    var rows = list.map(function (c) {
      var st = c.status === 'deleted' ? tag('已下架', 'err') : tag('已发布', 'ok');
      return [
        '<b>' + esc(c.title) + '</b>', fmt(c.startTime), fmt(c.endTime), cut(c.desc, 40) || '-', st,
        '<button class="ops-btn ghost" data-act="activityEdit:' + esc(c._id) + '">编辑</button> ' +
        (c.status === 'deleted' ? '' : '<button class="ops-btn danger" data-act="activityDel:' + esc(c._id) + '">下架</button>')
      ];
    });
    return toolbar + form + table(['活动', '开始', '结束', '说明', '状态', '操作'], rows);
  }

  /* ---------------- 工单 / 投稿 ---------------- */
  function renderTickets(d, kind) {
    var list = (d && d.list) || [];
    var opts = kind === 'feedback'
      ? [['pending', '待处理'], ['done', '已处理'], ['all', '全部']]
      : [['pending', '待审核'], ['approved', '已通过'], ['rejected', '已驳回'], ['all', '全部']];
    var toolbar =
      '<div class="ops-toolbar">' +
        '<select class="ops-select" id="opsStatus">' + opts.map(function (o) {
          return '<option value="' + o[0] + '"' + (S.status === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select>' +
        '<button class="ops-btn ghost" data-act="refresh">刷新</button>' +
        '<span class="grow"></span><span style="font-size:11px;color:var(--caption)">共 ' + list.length + ' 条</span>' +
      '</div>';
    var rows = list.map(function (c) {
      var stCls = c.status === 'pending' ? 'warn' : (c.status === 'rejected' ? 'err' : 'ok');
      var stTxt = { pending: '待处理', done: '已处理', approved: '已通过', rejected: '已驳回' }[c.status] || c.status;
      var ops;
      if (kind === 'feedback') {
        ops = c.status === 'done'
          ? '<button class="ops-btn ghost" data-act="feedbackReopen:' + esc(c._id) + '">重新打开</button>'
          : '<button class="ops-btn" data-act="feedbackDone:' + esc(c._id) + '">标记已处理</button>';
      } else {
        ops = '<button class="ops-btn" data-act="subApprove:' + esc(c._id) + '">通过</button> ' +
              '<button class="ops-btn danger" data-act="subReject:' + esc(c._id) + '">驳回</button>';
      }
      var title = kind === 'feedback' ? (c.type || '反馈') : (c.title || '投稿');
      return [
        '<b>' + esc(title) + '</b>', cut(kind === 'feedback' ? c.desc : c.content, 90) || '-',
        tag(stTxt, stCls), fmt(c.createTime), cut(c.adminNote, 30) || '-', ops
      ];
    });
    // 小程序端目前没有投稿入口，服务端接口保留供后续版本；这里明确说明，避免运营误判为故障
    var note = '';
    if (kind === 'submission') {
      note = '<div style="margin:0 0 12px;padding:10px 12px;border-radius:8px;' +
        'border:1px solid rgba(120,120,128,.25);font-size:12px;line-height:1.6;color:var(--caption,#888)">' +
        '当前小程序端未开放投稿入口，本页通常为空。服务端投稿接口与审核能力已保留；若后续开放投稿，' +
        '需先同步更新《用户服务协议》《隐私政策》与微信公众平台「用户隐私保护指引」再上线。' +
        '</div>';
    }
    return toolbar + note + table(['标题 / 类型', '内容', '状态', '提交时间', '备注', '操作'], rows);
  }

  /* ---------------- 灰度名单 ---------------- */
  function renderGray(d) {
    var gray = (d && d.grayUserList) || [];
    var admins = (d && d.adminOpenidList) || [];
    var form =
      '<form class="ops-form" id="opsGrayForm">' +
        '<label class="full">添加灰度用户 openid<input class="ops-input" name="openid" placeholder="微信 openid" required></label>' +
        '<label class="full"><button class="ops-btn" type="submit">添加</button></label>' +
      '</form>';
    var rows = gray.map(function (id) {
      return ['<code>' + esc(id) + '</code>', '<button class="ops-btn danger" data-act="grayDel:' + esc(id) + '">移除</button>'];
    });
    return '<div class="ops-desc">灰度用户清单（config.grayUserList）。小程序管理员名单在「管理员」页维护，这里只作对照展示。</div>' +
      form + table(['灰度用户 openid', '操作'], rows) +
      '<div class="ops-note">当前小程序管理员 openid：' + (admins.length ? esc(admins.join('、')) : '（空）') + '</div>';
  }

  /* ---------------- 数据同步 ---------------- */
  function renderSync() {
    var s = S.sync || {};
    function brief(v) {
      if (!v) return '未查询';
      if (v.error) return '<span style="color:var(--err)">' + esc(v.error) + '</span>';
      return '<span style="color:var(--ok)">' + esc(cut(JSON.stringify(v), 220)) + '</span>';
    }
    return '<div class="ops-desc">官方动态 / BWiki 数据同步原本藏在小程序兑换码页的管理面板里，现在统一在这里触发。同步函数耗时较长，若返回超时请稍后刷新状态。</div>' +
      '<div class="ops-toolbar">' +
        '<button class="ops-btn" data-act="syncRun:official">同步官方动态</button>' +
        '<button class="ops-btn" data-act="syncRun:bwiki">同步 BWiki</button>' +
        '<button class="ops-btn ghost" data-act="syncStatus">查询状态</button>' +
      '</div>' +
      '<div class="ops-block"><div class="ops-h">wiki-sync（官方动态）</div><div class="ops-pre">' + brief(s['wiki-sync']) + '</div></div>' +
      '<div class="ops-block" style="margin-top:12px"><div class="ops-h">bwiki-sync（BWiki）</div><div class="ops-pre">' + brief(s['bwiki-sync']) + '</div></div>';
  }

  /* ---------------- 载入 ---------------- */
  function load() {
    var k = S.tab;
    var p;
    if (k === 'redeem') p = A.api('opsRedeemList', { includeDeleted: S.showDeleted });
    else if (k === 'activity') p = A.api('opsActivityList', {});
    else if (k === 'feedback') p = A.api('opsFeedbackList', { status: S.status });
    else if (k === 'submission') p = A.api('opsSubmissionList', { status: S.status });
    else if (k === 'gray') p = A.api('opsGrayList', {});
    else p = Promise.resolve(null);
    return p.then(function (d) {
      S.data = d;
      var html;
      if (k === 'redeem') html = renderRedeem(d);
      else if (k === 'activity') html = renderActivity(d);
      else if (k === 'feedback') html = renderTickets(d, 'feedback');
      else if (k === 'submission') html = renderTickets(d, 'submission');
      else if (k === 'gray') html = renderGray(d);
      else html = renderSync();
      $('opsBody').innerHTML = html;
    }).catch(function (e) { msg('读取失败：' + ((e && e.message) || e), false) });
  }

  function overview() {
    return A.api('opsOverview').then(renderCards).catch(function () {});
  }

  function refresh() { tabsActive(S.tab); return Promise.all([overview(), load()]) }

  /* ---------------- 事件 ---------------- */
  root.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    var act = btn.getAttribute('data-act') || '';
    var parts = act.split(':');
    var kind = parts[0];
    var id = parts.slice(1).join(':');

    function run(promise, text) {
      return promise.then(function () { msg(text); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
    }

    if (kind === 'tab') { S.tab = id; S.formOpen = false; S.edit = null; S.status = 'pending'; refresh(); return; }
    if (kind === 'refresh') { refresh(); return; }
    if (kind === 'toggleForm') { S.formOpen = true; S.edit = null; $('opsBody').innerHTML = (S.tab === 'redeem' ? renderRedeem(S.data) : renderActivity(S.data)); return; }
    if (kind === 'closeForm') { S.formOpen = false; S.edit = null; load(); return; }
    if (kind === 'redeemDel') {
      if (!window.confirm('确定下架这个兑换码？')) return;
      run(A.api('opsRedeemRemove', { id: id }), '兑换码已下架'); return;
    }
    if (kind === 'activityEdit') {
      var list = (S.data && S.data.list) || [];
      S.edit = list.find(function (c) { return c._id === id }) || null;
      S.formOpen = true;
      $('opsBody').innerHTML = renderActivity(S.data); return;
    }
    if (kind === 'activityDel') {
      if (!window.confirm('确定下架这个活动？')) return;
      run(A.api('opsActivityRemove', { id: id }), '活动已下架'); return;
    }
    if (kind === 'feedbackDone') { run(A.api('opsFeedbackProcess', { id: id, status: 'done', adminNote: '后台处理' }), '工单已处理'); return; }
    if (kind === 'feedbackReopen') { run(A.api('opsFeedbackProcess', { id: id, status: 'pending', adminNote: '' }), '工单已重新打开'); return; }
    if (kind === 'subApprove') { run(A.api('opsSubmissionProcess', { id: id, status: 'approved', adminNote: '后台审核通过' }), '投稿已通过'); return; }
    if (kind === 'subReject') { run(A.api('opsSubmissionProcess', { id: id, status: 'rejected', adminNote: '后台审核驳回' }), '投稿已驳回'); return; }
    if (kind === 'grayDel') { run(A.api('opsGrayRemove', { openid: id }), '已移除灰度用户'); return; }
    if (kind === 'syncStatus') {
      A.api('opsSyncStatus').then(function (r) { S.sync = r; $('opsBody').innerHTML = renderSync(); msg('状态已刷新') })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (kind === 'syncRun') {
      msg('正在触发同步…');
      A.api('opsSyncRun', { target: id }).then(function () { msg('同步已触发'); return A.api('opsSyncStatus') })
        .then(function (r) { S.sync = r; $('opsBody').innerHTML = renderSync() })
        .catch(function (err) { msg('触发结果：' + ((err && err.message) || err), false) });
      return;
    }
  });

  root.addEventListener('change', function (e) {
    if (e.target.id === 'opsStatus') { S.status = e.target.value; load(); }
    if (e.target.id === 'opsShowDeleted') { S.showDeleted = !!e.target.checked; load(); }
    if (e.target.id === 'opsTabs') {}
  });

  root.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, d = f.elements;
    if (f.id === 'opsRedeemForm') {
      A.api('opsRedeemAdd', {
        code: d.code.value.trim(), reward: d.reward.value.trim(),
        source: d.source.value.trim(), expireTime: ts(d.expire.value)
      }).then(function (r) {
        var push = r && r.push;
        msg('兑换码已添加' + redeemPushTail(push));
        S.formOpen = false; return refresh();
      }).catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (f.id === 'opsActivityForm') {
      var payload = {
        title: d.title.value.trim(), startTime: ts(d.start.value),
        endTime: ts(d.end.value), desc: d.desc.value.trim()
      };
      var p = S.edit
        ? A.api('opsActivityUpdate', Object.assign({ id: S.edit._id }, payload))
        : A.api('opsActivityAdd', payload);
      p.then(function () { msg(S.edit ? '活动已更新' : '活动已添加'); S.formOpen = false; S.edit = null; return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (f.id === 'opsGrayForm') {
      A.api('opsGrayAdd', { openid: d.openid.value.trim() })
        .then(function () { msg('已添加灰度用户'); e.target.reset(); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
    }
  });

  window.OpsPanel = { onShow: refresh };
})();
