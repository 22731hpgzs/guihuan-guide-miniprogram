/* admin/admin-panel.js — 管理员页签：多账号 + 小程序 openid 名单 + 当前身份 */
(function () {
  'use strict';
  var A = window.ADMIN;
  var root = document.getElementById('pane-admin');
  if (!A || !A.api || !root) return;
  var esc = A.esc || function (s) { return String(s == null ? '' : s) };
  function $(id) { return document.getElementById(id) }
  function msg(t, ok) {
    var el = $('admMsg');
    if (!el) return;
    el.textContent = t || '';
    el.className = 'ops-msg ' + (ok === false ? 'err' : 'ok');
  }

  root.innerHTML =
    '<section class="glass panel ops-panel">' +
      '<div class="panel-title">管理员 <span class="ops-sub">多账号 · 按人审计 · 小程序名单</span></div>' +
      '<div id="admIdentity" class="ops-identity">正在读取当前身份…</div>' +
      '<div class="ops-msg" id="admMsg"></div>' +
      '<div class="ops-cols">' +
        '<div class="ops-block">' +
          '<div class="ops-h">后台管理员账号</div>' +
          '<div class="ops-desc">每个账号独立口令，所有写操作日志都会记录到具体的人。超管口令（config）始终作为 owner 兜底有效，不会因为账号被清空而把人锁在门外。</div>' +
          '<div class="ops-toolbar"><button class="ops-btn ghost" data-act="refresh">刷新</button></div>' +
          '<div id="admList" class="ops-list"></div>' +
          '<form class="ops-form" id="admAddForm">' +
            '<label>用户名<input class="ops-input" name="username" placeholder="如 editor01" required></label>' +
            '<label>初始口令<input class="ops-input" name="password" type="password" placeholder="至少 10 位，含字母和数字" required></label>' +
            '<label>角色<select class="ops-select" name="role"><option value="admin">普通管理员</option><option value="owner">超级管理员</option></select></label>' +
            '<label class="full"><button class="ops-btn" type="submit">新增账号</button></label>' +
          '</form>' +
          '<div class="ops-note">普通管理员可使用全部运营功能，但不能增删管理员账号或改动其他账号的角色。</div>' +
        '</div>' +
        '<div class="ops-block">' +
          '<div class="ops-h">小程序管理员 openid 名单</div>' +
          '<div class="ops-desc">这份名单仍用于小程序侧兑换码、活动、工单等云函数的管理员判定。小程序内的「密码自助开通」已下线，统一在这里增删，避免绕过后台自行提权。</div>' +
          '<div class="ops-toolbar"><button class="ops-btn ghost" data-act="refresh">刷新</button></div>' +
          '<div id="admWxList" class="ops-list"></div>' +
          '<form class="ops-form" id="admWxForm">' +
            '<label class="full">openid<input class="ops-input" name="openid" placeholder="微信 openid" required></label>' +
            '<label class="full"><button class="ops-btn" type="submit">添加管理员</button></label>' +
          '</form>' +
          '<div class="ops-note">添加后立即生效，无需重新发版。小程序「我的」页已不再显示隐藏开通入口。</div>' +
        '</div>' +
      '</div>' +
    '</section>';

  function renderIdentity(who) {
    $('admIdentity').innerHTML =
      '<span>当前登录：<b>' + esc(who.username) + '</b></span>' +
      '<span class="ops-tag ' + (who.isOwner ? 'ok' : '') + '">' + (who.role === 'owner' ? '超级管理员' : '管理员') + '</span>' +
      '<span>身份 ID：' + esc(who.uid) + '</span>' +
      '<span class="grow" style="flex:1"></span>' +
      '<span>所有操作按此身份写入审计日志</span>';
  }

  function renderAdmins(list, canManage) {
    var box = $('admList');
    var form = $('admAddForm');
    if (!canManage) {
      form.hidden = true;
      box.innerHTML = '<div class="ops-empty">仅超级管理员可以查看与管理后台账号</div>';
      return;
    }
    form.hidden = false;
    if (!list.length) {
      box.innerHTML = '<div class="ops-empty">还没有独立账号，当前只有超管口令</div>';
      return;
    }
    box.innerHTML = list.map(function (d) {
      var roleTxt = d.role === 'owner' ? '超管' : '管理员';
      var stateTag = d.enabled
        ? '<span class="ops-tag ok">已启用</span>'
        : '<span class="ops-tag err">已停用</span>';
      return '<div class="ops-row">' +
        '<code>' + esc(d.username) + '</code>' +
        '<span class="ops-tag">' + roleTxt + '</span>' + stateTag +
        '<input class="ops-input" data-pwd="' + esc(d.id) + '" type="password" placeholder="新口令" style="width:104px;padding:5px 8px">' +
        '<button class="ops-btn ghost" data-act="pwd:' + esc(d.id) + '">改密</button>' +
        '<button class="ops-btn ghost" data-act="toggle:' + esc(d.id) + ':' + (d.enabled ? '0' : '1') + '">' + (d.enabled ? '停用' : '启用') + '</button>' +
        '<button class="ops-btn danger" data-act="del:' + esc(d.id) + '">删除</button>' +
      '</div>';
    }).join('');
  }

  function renderWx(list) {
    var box = $('admWxList');
    if (!list.length) {
      box.innerHTML = '<div class="ops-empty">名单为空（小程序内没有任何管理员）</div>';
      return;
    }
    box.innerHTML = list.map(function (id) {
      return '<div class="ops-row"><code>' + esc(id) + '</code>' +
        '<button class="ops-btn danger" data-act="wxdel:' + esc(id) + '">移除</button></div>';
    }).join('');
  }

  function refresh() {
    return A.api('whoami').then(function (who) {
      renderIdentity(who);
      return A.api('listWxAdmins').then(function (wx) {
        renderWx(wx.list || []);
        if (!who.isOwner) { renderAdmins([], false); return; }
        return A.api('listAdmins').then(function (adm) { renderAdmins(adm.list || [], true) });
      });
    }).catch(function (e) { msg('读取失败：' + ((e && e.message) || e), false) });
  }

  root.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    var act = btn.getAttribute('data-act') || '';
    if (act === 'refresh') { refresh(); return; }

    var parts = act.split(':');
    var kind = parts[0];
    if (kind === 'toggle') {
      A.api('updateAdmin', { id: parts[1], enabled: parts[2] === '1' })
        .then(function () { msg('账号状态已更新'); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (kind === 'pwd') {
      var inp = root.querySelector('[data-pwd="' + parts[1] + '"]');
      var pwd = inp && inp.value ? inp.value : '';
      if (pwd.length < 10) { msg('新口令至少 10 位', false); return; }
      A.api('updateAdmin', { id: parts[1], password: pwd })
        .then(function () { msg('口令已重置'); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (kind === 'del') {
      if (!window.confirm('确定删除这个后台管理员账号？')) return;
      A.api('removeAdmin', { id: parts[1] })
        .then(function () { msg('账号已删除'); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
      return;
    }
    if (kind === 'wxdel') {
      if (!window.confirm('确定把这个 openid 从小程序管理员名单移除？')) return;
      A.api('removeWxAdmin', { openid: parts[1] })
        .then(function () { msg('已移除'); return refresh() })
        .catch(function (err) { msg((err && err.message) || err, false) });
    }
  });

  $('admAddForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target.elements;
    var d = { username: f.username.value.trim(), password: f.password.value, role: f.role.value };
    A.api('addAdmin', d)
      .then(function () { msg('账号已创建：' + d.username); e.target.reset(); return refresh() })
      .catch(function (err) { msg((err && err.message) || err, false) });
  });

  $('admWxForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target.elements;
    var openid = f.openid.value.trim();
    A.api('addWxAdmin', { openid: openid })
      .then(function () { msg('已添加小程序管理员'); e.target.reset(); return refresh() })
      .catch(function (err) { msg((err && err.message) || err, false) });
  });

  window.AdminPanel = { onShow: refresh };
})();
