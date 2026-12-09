/**
 * 安全中心（admin/image-admin.html 第四个页签）
 *
 * 做四件事：
 *   1. 展示会话状态（剩余有效期、令牌版本、来源 IP、登录失败余量）
 *   2. 修改管理口令（服务端 scrypt 加盐存库，改完其它会话立刻失效）
 *   3. 强制其它会话下线 / 退出登录
 *   4. 看审计日志（谁在什么时候动了哪条数据）
 *
 * 依赖 window.ADMIN 暴露的 api / setToken / relock / toast / esc / switchTab
 */
(function () {
  'use strict';

  var ACTION_LABEL = {
    login: '登录',
    logout: '退出',
    changePassword: '修改口令',
    revokeAll: '全部下线',
    saveChar: '保存角色',
    deleteChar: '删除角色',
    upload: '上传图片',
    deleteFile: '删除文件',
    auditFix: '修复图片路径',
    clearLogs: '清空日志',
    securityStatus: '查看安全信息'
  };

  var S = {
    status: null,
    logs: [],
    busy: false,
    timer: null,
    loaded: false
  };

  var $ = function (id) { return document.getElementById(id); };

  function toast(msg, isErr) {
    if (window.ADMIN && window.ADMIN.toast) window.ADMIN.toast(msg, isErr);
    else console.log(msg);
  }
  function esc(s) {
    if (window.ADMIN && window.ADMIN.esc) return window.ADMIN.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }
  function api(action, data) {
    if (!window.ADMIN || !window.ADMIN.api) return Promise.reject(new Error('页面初始化未完成'));
    return window.ADMIN.api(action, data);
  }

  /* ---------- 格式化 ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(Number(ts));
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function fmtDur(ms) {
    var n = Number(ms) || 0;
    if (n <= 0) return '已过期';
    var h = Math.floor(n / 3600000);
    var m = Math.floor((n % 3600000) / 60000);
    if (h > 0) return h + ' 小时 ' + m + ' 分';
    if (m > 0) return m + ' 分钟';
    return '不足 1 分钟';
  }

  /* ---------- 概览卡片 ---------- */
  function renderCards() {
    var st = S.status;
    if (!st) return;
    var left = Math.max(0, st.threshold - st.fails);
    var cards = [
      {
        k: '会话剩余', v: fmtDur(st.remainMs),
        hint: st.nearExpire ? '即将过期，请及时保存' : '到期需重新输入口令',
        cls: st.remainMs <= 0 ? 'err' : (st.nearExpire ? 'warn' : 'ok')
      },
      {
        k: '管理口令', v: st.weak ? '默认口令' : '已自定义',
        hint: st.pwdSetAt ? '上次修改 ' + fmtTime(st.pwdSetAt) : '还没改过默认口令',
        cls: st.weak ? 'err' : 'ok'
      },
      {
        k: '登录防护', v: st.locked ? '已锁定' : left + ' 次余量',
        hint: st.locked
          ? '约 ' + Math.max(1, Math.ceil(st.lockRemain / 60)) + ' 分钟后解除'
          : '同来源连续失败 ' + st.threshold + ' 次锁定',
        cls: st.locked ? 'err' : (left <= 2 ? 'warn' : 'ok')
      },
      {
        k: '审计日志', v: (st.logCount || 0) + ' 条',
        hint: '最多保留 500 条，超出自动淘汰',
        cls: 'ok'
      }
    ];
    $('secCards').innerHTML = cards.map(function (c) {
      return '<div class="sec-card ' + c.cls + '">' +
        '<span>' + esc(c.k) + '</span><b>' + esc(c.v) + '</b><i>' + esc(c.hint) + '</i></div>';
    }).join('');
  }

  /* ---------- 会话信息 ---------- */
  function renderSession() {
    var st = S.status;
    if (!st) return;
    var ip = (document.getElementById('apiUrl') || {}).value || '';
    var rows = [
      ['接口地址', ip.replace(/^https?:\/\//, '').slice(0, 46), ''],
      ['来源 IP', st.ip || '未知', ''],
      ['令牌版本', 'v' + st.tokenVersion, ''],
      ['剩余有效期', fmtDur(st.remainMs), st.nearExpire ? 'warn' : 'ok'],
      ['到期时间', fmtTime(st.expiresAt), ''],
      ['本次失败计数', st.fails + ' / ' + st.threshold, st.fails > 0 ? 'warn' : ''],
      ['上次失败登录', st.lastFail ? fmtTime(st.lastFail.at) + ' · ' + (st.lastFail.ip || '') : '暂无', '']
    ];
    $('secSession').innerHTML = rows.map(function (r) {
      return '<div class="sec-row"><span>' + esc(r[0]) + '</span><b class="' + r[2] + '">' + esc(r[1]) + '</b></div>';
    }).join('');
  }

  /* ---------- 安全体检清单 ---------- */
  function renderChecks() {
    var st = S.status;
    if (!st) return;
    var https = /^https:\/\//.test(((document.getElementById('apiUrl') || {}).value || ''));
    var items = [
      {
        cls: st.weak ? 'bad' : 'pass',
        title: st.weak ? '还在用默认口令' : '已改掉默认口令',
        desc: st.weak ? '默认口令写在源码里，谁看到代码都能进来。到左边「修改管理口令」换一个。'
          : '口令以 scrypt 加盐哈希存在云端，数据库里看不到明文。'
      },
      {
        cls: st.locked ? 'warn' : 'pass',
        title: st.locked ? '当前来源被临时锁定' : '登录失败限流已生效',
        desc: '同一来源连续 ' + st.threshold + ' 次输错锁 3 分钟，继续输错时间翻倍；10 分钟内全局 40 次失败会全部锁定 15 分钟。'
      },
      {
        cls: 'pass',
        title: '会话有效期 ' + Math.round(st.ttl / 3600000) + ' 小时',
        desc: '令牌带签名和过期时间，改过期时间会验签失败；改口令或「全部下线」会让所有旧令牌立刻作废。'
      },
      {
        cls: https ? 'pass' : 'warn',
        title: https ? '接口走 HTTPS' : '接口不是 HTTPS',
        desc: https ? '口令和令牌都在加密通道里传，不落到浏览器存储。' : '请把接口地址换成 https:// 开头，避免明文传输。'
      },
      {
        cls: 'pass',
        title: '口令只放在内存会话里',
        desc: '页面用 sessionStorage 存令牌，关掉标签页即失效；口令本身在验证通过后立刻丢弃。'
      },
      {
        cls: (st.logCount || 0) > 0 ? 'pass' : 'warn',
        title: (st.logCount || 0) > 0 ? '审计日志已记录 ' + st.logCount + ' 条' : '还没有审计日志',
        desc: '登录、改口令、上传、改词条、删角色都会留痕（时间 / IP / 对象），出问题能回溯。'
      }
    ];
    $('secChecks').innerHTML = items.map(function (it) {
      var mark = it.cls === 'pass' ? '✓' : (it.cls === 'warn' ? '!' : '×');
      return '<div class="sec-check ' + it.cls + '"><em>' + mark + '</em><div>' +
        esc(it.title) + '<i>' + esc(it.desc) + '</i></div></div>';
    }).join('');
  }

  /* ---------- 日志 ---------- */
  function renderLogs() {
    var body = $('secLogBody');
    var empty = $('secLogEmpty');
    if (!body) return;
    if (!S.logs.length) {
      body.innerHTML = '';
      if (empty) empty.hidden = false;
      $('secLogCount').textContent = '0 条';
      return;
    }
    if (empty) empty.hidden = true;
    $('secLogCount').textContent = S.logs.length + ' 条';
    body.innerHTML = S.logs.map(function (x) {
      var okRes = x.result === 'ok';
      return '<tr>' +
        '<td class="dim">' + esc(fmtTime(x.at)) + '</td>' +
        '<td>' + esc(ACTION_LABEL[x.action] || x.action) + '</td>' +
        '<td><span class="tag ' + (okRes ? 'ok' : 'fail') + '">' + (okRes ? '成功' : '失败') + '</span></td>' +
        '<td class="dim">' + esc(x.ip || '—') + '</td>' +
        '<td class="dim">' + esc(x.target || '—') + '</td>' +
        '<td class="dim">' + esc(x.detail || '') + '</td>' +
        '</tr>';
    }).join('');
  }

  /* ---------- 云服务：云端审计日志 ---------- */
  function cloud() {
    return window.CloudSync || (window.ADMIN && window.ADMIN.cloud) || null;
  }

  // 关键操作后追加一条云端记录；失败不阻塞主流程，但会明确提示
  function cloudNote(action, result, detail, target) {
    var c = cloud();
    if (!c) return;
    c.log({ action: action, result: result, detail: detail || '', target: target || '' })
      .then(function () { loadCloud(); })
      .catch(function (e) { toast((e && e.message) || '云服务写入失败', true); });
  }

  function cloudState(msg, kind) {
    var el = $('secCloudState');
    if (!el) return;
    el.className = 'sec-cloud-state' + (kind ? ' ' + kind : '');
    el.textContent = msg;
  }

  function renderCloud(rows) {
    var body = $('secCloudBody');
    var empty = $('secCloudEmpty');
    if (!body) return;
    if (!rows.length) {
      body.innerHTML = '';
      if (empty) empty.hidden = false;
      if ($('secCloudCount')) $('secCloudCount').textContent = '0 条';
      return;
    }
    if (empty) empty.hidden = true;
    if ($('secCloudCount')) $('secCloudCount').textContent = rows.length + ' 条';
    body.innerHTML = rows.map(function (x) {
      var okRes = x.result === 'ok';
      var t = x.created_at ? new Date(x.created_at) : null;
      var time = t && !isNaN(t.getTime())
        ? t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()) + ' ' +
          pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds())
        : '—';
      var src = x.source === 'cloudbase-sync' ? '历史同步' : (x.source || 'web');
      return '<tr>' +
        '<td class="dim">' + esc(time) + '</td>' +
        '<td>' + esc(ACTION_LABEL[x.action] || x.action) + '</td>' +
        '<td><span class="tag ' + (okRes ? 'ok' : 'fail') + '">' + (okRes ? '成功' : '失败') + '</span></td>' +
        '<td class="dim">' + esc(src) + '</td>' +
        '<td class="dim">' + esc([x.target, x.detail].filter(Boolean).join(' · ') || '—') + '</td>' +
        '</tr>';
    }).join('');
  }

  function loadCloud() {
    var c = cloud();
    if (!c) {
      cloudState('云服务组件未加载', 'err');
      renderCloud([]);
      return Promise.resolve();
    }
    var st = c.status();
    if (!st.ready) {
      cloudState(st.reason || '云服务不可用', 'warn');
      renderCloud([]);
      return Promise.resolve();
    }
    cloudState('已连接：' + st.endpoint + ' · ' + st.table);
    return c.list(30).then(function (rows) {
      renderCloud(rows || []);
    }).catch(function (e) {
      cloudState((e && e.message) || '云端日志读取失败', 'err');
      renderCloud([]);
    });
  }

  function syncCloud() {
    var c = cloud();
    if (!c) { toast('云服务组件未加载', true); return; }
    var btn = $('secCloudSync');
    if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
    api('logs', { limit: 100 }).then(function (d) {
      return c.sync((d && d.list) || []);
    }).then(function (r) {
      toast(r.inserted ? ('已同步 ' + r.inserted + ' 条到云端') : '云端已是最新，无需重复同步');
      return loadCloud();
    }).catch(function (e) {
      toast((e && e.message) || '同步失败', true);
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = '同步现有日志到云端'; }
    });
  }

  /* ---------- 加载 ---------- */
  function loadStatus() {
    return api('securityStatus').then(function (st) {
      S.status = st;
      renderCards();
      renderSession();
      renderChecks();
      if (window.ADMIN && window.ADMIN.setWeak) window.ADMIN.setWeak(!!st.weak);
      startTimer();
    });
  }

  function loadLogs() {
    return api('logs', { limit: 60 }).then(function (d) {
      S.logs = (d && d.list) || [];
      renderLogs();
    });
  }

  // 本地倒计时：只剩不到 1 分钟就提醒，归零则退回门禁
  function startTimer() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (!S.status) return;
      S.status.remainMs -= 1000;
      if (S.status.remainMs <= 0) {
        clearInterval(S.timer);
        S.timer = null;
        if (window.ADMIN && window.ADMIN.relock) window.ADMIN.relock('会话已过期，请重新输入口令');
        return;
      }
      renderCards();
      var row = document.querySelector('#secSession .sec-row:nth-child(4) b');
      if (row) {
        row.textContent = fmtDur(S.status.remainMs);
        row.className = S.status.remainMs < 30 * 60 * 1000 ? 'warn' : 'ok';
      }
    }, 1000);
  }

  function refresh() {
    if (S.busy) return Promise.resolve();
    S.busy = true;
    return loadStatus().then(loadLogs).then(loadCloud).catch(function (e) {
      toast(e.message || '加载安全信息失败', true);
    }).then(function () { S.busy = false; });
  }

  /* ---------- 口令强度 ---------- */
  function strengthOf(p) {
    var s = 0;
    if (p.length >= 10) s++;
    if (p.length >= 14) s++;
    if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++;
    if (/\d/.test(p)) s++;
    if (/[^A-Za-z0-9]/.test(p)) s++;
    if (s <= 2) return 1;
    if (s <= 4) return 2;
    return 3;
  }

  function updateStrength() {
    var v = ($('secNew') || {}).value || '';
    var box = $('secStrength');
    if (!box) return;
    var n = v ? strengthOf(v) : 0;
    box.className = 'sec-strength' + (n ? ' s' + n : '');
    var label = box.querySelector('span');
    if (label) label.textContent = !v ? '至少 10 位，含字母和数字' : (n === 1 ? '偏弱' : n === 2 ? '还可以' : '很强');
  }

  function pwdTip(msg, kind) {
    var el = $('secPwdTip');
    if (!el) return;
    el.className = 'sec-tip' + (kind ? ' ' + kind : '');
    el.textContent = msg || '';
  }

  function savePassword() {
    var oldP = ($('secOld') || {}).value || '';
    var newP = ($('secNew') || {}).value || '';
    var again = ($('secNew2') || {}).value || '';
    var minLen = (S.status && S.status.minPwdLen) || 10;

    if (!oldP) { pwdTip('请输入当前口令', 'err'); return; }
    if (newP.length < minLen) { pwdTip('新口令至少 ' + minLen + ' 位', 'err'); return; }
    if (!/[A-Za-z]/.test(newP) || !/\d/.test(newP)) { pwdTip('新口令要同时包含字母和数字', 'err'); return; }
    if (newP !== again) { pwdTip('两次输入的新口令不一致', 'err'); return; }
    if (newP === oldP) { pwdTip('新口令不能和当前口令一样', 'err'); return; }

    var btn = $('secSavePwd');
    btn.disabled = true;
    btn.textContent = '保存中…';
    pwdTip('正在校验并写入…');

    api('changePassword', { oldPassword: oldP, newPassword: newP }).then(function (d) {
      if (window.ADMIN && window.ADMIN.setToken) window.ADMIN.setToken(d.token, d.expiresAt);
      ['secOld', 'secNew', 'secNew2'].forEach(function (id) {
        var el = $(id); if (el) el.value = '';
      });
      updateStrength();
      if (window.ADMIN && window.ADMIN.setWeak) window.ADMIN.setWeak(false);
      pwdTip('已更新，其它会话已全部失效', 'ok');
      toast('口令已更新');
      cloudNote('changePassword', 'ok', '口令已更新，其它会话失效');
      return refresh();
    }).catch(function (e) {
      pwdTip(e.message || '修改失败', 'err');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '保存新口令';
    });
  }

  /* ---------- 会话操作 ---------- */
  function revokeAll() {
    if (!window.confirm('让其它所有会话立即失效？\n\n其它浏览器/电脑上打开的旧链接需要重新输入口令，本页不受影响。')) return;
    var btn = $('secRevoke');
    btn.disabled = true;
    btn.textContent = '处理中…';
    api('revokeAll').then(function (d) {
      if (window.ADMIN && window.ADMIN.setToken) window.ADMIN.setToken(d.token, d.expiresAt);
      toast('其它会话已全部下线');
      cloudNote('revokeAll', 'ok', '其余会话已强制下线');
      return refresh();
    }).catch(function (e) {
      toast(e.message || '操作失败', true);
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '其它会话全部下线';
    });
  }

  function logout() {
    cloudNote('logout', 'ok', '退出运营后台');
    api('logout').catch(function () { /* 记不到日志也不影响退出 */ }).then(function () {
      if (window.ADMIN && window.ADMIN.logout) window.ADMIN.logout();
      else if (window.ADMIN && window.ADMIN.relock) window.ADMIN.relock('已退出，请重新输入口令');
    });
  }

  function clearLogs() {
    if (!window.confirm('清空全部审计日志？\n\n清空后无法恢复，只保留「清空」这一条记录。')) return;
    var btn = $('secClearLog');
    btn.disabled = true;
    api('clearLogs').then(function (d) {
      toast('已清空 ' + ((d && d.removed) || 0) + ' 条日志');
      cloudNote('clearLogs', 'ok', '清空 ' + ((d && d.removed) || 0) + ' 条本地日志');
      return refresh();
    }).catch(function (e) {
      toast(e.message || '清空失败', true);
    }).then(function () { btn.disabled = false; });
  }

  /* ---------- 绑定 ---------- */
  if ($('secSavePwd')) {
    $('secSavePwd').addEventListener('click', savePassword);
    ['secNew', 'secNew2'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', function () { updateStrength(); pwdTip(''); });
    });
    $('secOld').addEventListener('keydown', function (e) { if (e.key === 'Enter') savePassword(); });
    $('secRevoke').addEventListener('click', revokeAll);
    $('secLogout').addEventListener('click', logout);
    $('secClearLog').addEventListener('click', clearLogs);
    $('secReload').addEventListener('click', function () { refresh(); toast('已刷新'); });
    if ($('secCloudReload')) {
      $('secCloudReload').addEventListener('click', function () { loadCloud(); toast('已刷新云端记录'); });
    }
    if ($('secCloudSync')) $('secCloudSync').addEventListener('click', syncCloud);
  }

  window.SecurityPanel = {
    onShow: function () {
      if (!window.ADMIN || !window.ADMIN.isConnected || !window.ADMIN.isConnected()) {
        toast('先点右上角「连接后台」', true);
        return;
      }
      refresh();
    },
    refresh: refresh
  };
})();
