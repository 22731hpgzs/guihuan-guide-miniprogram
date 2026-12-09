/**
 * 数据体检面板（admin/image-admin.html 第三个页签）
 *
 * 做三件事：
 *   1. 扫描 characters / news / pvs 等集合的图片字段，找出「包内路径」「占位图」「空封面」
 *   2. 把包内路径一键改成云存储 fileID（只改顶层字段，嵌套字段交给人工）
 *   3. 校验 fileID 在云存储里是否真实存在（分批 50 个，避免云函数超时）
 *
 * 依赖 window.ADMIN（主页面暴露的 getApp / isConnected / toast / esc）
 */
(function () {
  'use strict';

  var API = 'admin-api';
  var TOKEN_KEY = 'gh_admin_token';

  var TYPE_LABEL = {
    empty: '空封面',
    local: '包内路径',
    placeholder: '占位图'
  };

  var S = {
    issues: [],
    summary: null,
    filter: 'all',
    missing: {},     // fileID → true，校验后不存在的
    verified: false,
    busy: false
  };

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    if (window.ADMIN && window.ADMIN.esc) return window.ADMIN.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  function toast(msg, isErr) {
    if (window.ADMIN && window.ADMIN.toast) window.ADMIN.toast(msg, isErr);
    else console.log(msg);
  }

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function call(action, data) {
    var a = window.ADMIN && window.ADMIN.getApp();
    if (!a) return Promise.reject(new Error('未连接云环境，请先点右上角「连接云存储」'));
    var tk = getToken();
    if (!tk) {
      if (window.ADMIN && window.ADMIN.relock) window.ADMIN.relock('需要口令才能体检，请重新输入');
      return Promise.reject(new Error('需要管理员口令'));
    }
    return a.callFunction({
      name: API,
      data: Object.assign({ action: action, token: tk }, data || {})
    }).then(function (res) {
      var r = (res && res.result) || {};
      if (r.code === 401) {
        if (window.ADMIN && window.ADMIN.relock) window.ADMIN.relock('登录已失效，请重新输入口令');
        throw new Error('登录已失效，请重新输入口令');
      }
      if (r.code !== 0) throw new Error(r.msg || ('接口错误 ' + r.code));
      return r.data;
    });
  }

  /* ================= 渲染 ================= */
  function renderStats() {
    var box = $('auStats');
    var s = S.summary;
    if (!s) { box.hidden = true; return; }
    box.hidden = false;

    var items = [
      { k: 'docs', label: '文档总数', v: s.docs, cls: '' },
      { k: 'empty', label: '空封面', v: s.empty, cls: s.empty ? 'err' : 'ok' },
      { k: 'local', label: '包内路径', v: s.local, cls: s.local ? 'warn' : 'ok' },
      { k: 'placeholder', label: '占位图', v: s.placeholder, cls: s.placeholder ? 'warn' : 'ok' }
    ];

    var html = items.map(function (it) {
      return '<div class="au-stat ' + it.cls + '"><b>' + it.v + '</b><span>' + it.label + '</span></div>';
    }).join('');

    var cols = Object.keys(s.byCollection || {}).map(function (name) {
      var c = s.byCollection[name];
      var bad = c.local + c.placeholder + c.empty;
      return '<span class="au-chip' + (bad ? ' bad' : '') + '">' + esc(name) +
        ' <i>' + c.docs + '</i>' + (bad ? ' · ' + bad + ' 处' : '') + '</span>';
    }).join('');

    box.innerHTML = '<div class="au-stat-row">' + html + '</div>' +
      '<div class="au-chip-row">' + cols + '</div>';
  }

  function visibleIssues() {
    if (S.filter === 'all') return S.issues;
    if (S.filter === 'missing') return S.issues.filter(function (it) { return S.missing[it.value]; });
    return S.issues.filter(function (it) { return it.type === S.filter; });
  }

  function renderTable() {
    var body = $('auBody');
    var list = visibleIssues();
    var empty = $('auEmpty');
    var wrap = $('auTableWrap');

    if (!S.issues.length) {
      wrap.hidden = true;
      empty.hidden = false;
      empty.textContent = S.summary ? '没发现问题，所有图片字段都正常' : '点「开始扫描」检查全库图片字段';
      return;
    }

    wrap.hidden = false;
    empty.hidden = list.length > 0;

    body.innerHTML = list.map(function (it, i) {
      var idx = S.issues.indexOf(it);
      var isMissing = !!S.missing[it.value];
      var canFix = it.type === 'local' && !/[.[]/.test(it.field);
      var val = it.value || '（空）';
      var short = val.length > 52 ? val.slice(0, 49) + '…' : val;

      return '<tr data-i="' + idx + '">' +
        '<td><span class="au-badge ' + it.type + '">' + TYPE_LABEL[it.type] + '</span></td>' +
        '<td class="au-col">' + esc(it.col) + '</td>' +
        '<td class="au-name" title="' + esc(it.id) + '">' + esc(it.name || it.id) + '</td>' +
        '<td><code class="au-field">' + esc(it.field) + '</code></td>' +
        '<td class="au-val" title="' + esc(val) + '">' +
          (isMissing ? '<span class="au-miss">文件不存在</span> ' : '') +
          '<span class="' + (it.type === 'empty' ? 'au-dim' : '') + '">' + esc(short) + '</span>' +
        '</td>' +
        '<td class="au-op">' +
          (canFix
            ? '<button class="au-btn au-fix" data-i="' + idx + '">修复</button>'
            : '<span class="au-manual">' +
                (it.type === 'empty' ? '待补图'
                  : it.type === 'placeholder' ? '待换图'
                  : '需手改') + '</span>') +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function renderFilters() {
    var box = $('auFilters');
    box.hidden = !S.issues.length;

    var counts = {
      all: S.issues.length,
      empty: S.issues.filter(function (i) { return i.type === 'empty'; }).length,
      local: S.issues.filter(function (i) { return i.type === 'local'; }).length,
      placeholder: S.issues.filter(function (i) { return i.type === 'placeholder'; }).length,
      missing: S.issues.filter(function (i) { return S.missing[i.value]; }).length
    };

    var defs = [
      { k: 'all', label: '全部' },
      { k: 'empty', label: '空封面' },
      { k: 'local', label: '包内路径' },
      { k: 'placeholder', label: '占位图' }
    ];
    if (S.verified) defs.push({ k: 'missing', label: '文件不存在' });

    box.innerHTML = defs.map(function (d) {
      return '<button class="au-tab' + (S.filter === d.k ? ' active' : '') + '" data-filter="' + d.k + '">' +
        d.label + '<i>' + (counts[d.k] || 0) + '</i></button>';
    }).join('');
  }

  function render() {
    renderStats();
    renderFilters();
    renderTable();

    var fixable = S.issues.filter(function (it) {
      return it.type === 'local' && !/[.[]/.test(it.field);
    }).length;
    $('auFixAll').disabled = !fixable || S.busy;
    $('auFixAll').textContent = fixable ? '一键修复 ' + fixable + ' 处' : '一键修复';
    $('auVerify').disabled = !S.issues.length || S.busy;
  }

  /* ================= 扫描 ================= */
  function scan() {
    if (S.busy) return;
    if (!getToken()) {
      toast('需要管理员口令，请先到「角色词条」页登录', true);
      return;
    }
    S.busy = true;
    S.missing = {};
    S.verified = false;
    $('auScan').disabled = true;
    $('auScan').textContent = '扫描中…';

    call('audit').then(function (data) {
      S.issues = data.issues || [];
      S.summary = data.summary || null;
      S.filter = 'all';

      var skipped = (S.summary && S.summary.missingCollections) || [];
      var msg = '扫描完成：' + S.issues.length + ' 处待处理';
      if (data.truncated) msg += '（仅显示前 500 条，共 ' + data.total + '）';
      if (skipped.length) msg += '；集合不存在已跳过：' + skipped.join('、');
      toast(msg);
    }).catch(function (e) {
      toast(e.message || String(e), true);
    }).then(function () {
      S.busy = false;
      $('auScan').disabled = false;
      $('auScan').textContent = '重新扫描';
      render();
    });
  }

  /* ================= 修复 ================= */
  function fixOne(it) {
    return call('auditFix', {
      col: it.col, id: it.id, field: it.field, value: it.value
    }).then(function () {
      it.type = 'cloud';
      it.value = '已修复';
      return true;
    }).catch(function (e) {
      return e.message || String(e);
    });
  }

  function fixSingle(idx) {
    var it = S.issues[idx];
    if (!it || S.busy) return;
    S.busy = true;
    render();
    fixOne(it).then(function (r) {
      S.busy = false;
      if (r === true) toast('已修复：' + it.col + ' / ' + it.name + ' / ' + it.field);
      else toast('修复失败：' + r, true);
      S.issues = S.issues.filter(function (x) { return x.type !== 'cloud'; });
      render();
    });
  }

  function fixAll() {
    if (S.busy) return;
    var targets = S.issues.filter(function (it) {
      return it.type === 'local' && !/[.[]/.test(it.field);
    });
    if (!targets.length) { toast('没有可自动修复的条目'); return; }

    S.busy = true;
    render();
    var ok = 0, fail = 0, i = 0;

    function next() {
      if (i >= targets.length) {
        S.busy = false;
        S.issues = S.issues.filter(function (x) { return x.type !== 'cloud'; });
        render();
        toast(fail ? ('修复完成：成功 ' + ok + ' 处，失败 ' + fail + ' 处')
                   : ('全部修复成功，共 ' + ok + ' 处'));
        return;
      }
      var it = targets[i++];
      fixOne(it).then(function (r) {
        if (r === true) ok++; else fail++;
        if (i % 5 === 0 || i === targets.length) {
          $('auFixAll').textContent = '修复中 ' + i + '/' + targets.length;
        }
        next();
      });
    }
    next();
  }

  /* ================= 校验 fileID 是否存在 ================= */
  function verify() {
    if (S.busy) return;
    var ids = [];
    S.issues.forEach(function (it) {
      if (typeof it.value === 'string' && it.value.indexOf('cloud://') === 0 && ids.indexOf(it.value) < 0) {
        ids.push(it.value);
      }
    });
    if (!ids.length) { toast('没有需要校验的云存储路径'); return; }

    S.busy = true;
    $('auVerify').disabled = true;
    $('auVerify').textContent = '校验中 0/' + ids.length;

    var chunks = [];
    for (var i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
    var missing = {};
    var done = 0;

    var chain = Promise.resolve();
    chunks.forEach(function (chunk) {
      chain = chain.then(function () {
        return call('auditVerify', { fileIDs: chunk }).then(function (d) {
          (d.missing || []).forEach(function (f) { missing[f] = true; });
          done += chunk.length;
          $('auVerify').textContent = '校验中 ' + done + '/' + ids.length;
        }).catch(function (e) {
          toast('校验中断：' + (e.message || e), true);
        });
      });
    });

    chain.then(function () {
      S.missing = missing;
      S.verified = true;
      S.busy = false;
      $('auVerify').disabled = false;
      $('auVerify').textContent = '重新校验';
      var n = Object.keys(missing).length;
      if (n) {
        S.filter = 'missing';
        toast('发现 ' + n + ' 个文件在云存储里不存在');
      } else {
        toast('全部 ' + ids.length + ' 个文件都存在');
      }
      render();
    });
  }

  /* ================= 事件 ================= */
  function bind() {
    $('auScan').addEventListener('click', scan);
    $('auFixAll').addEventListener('click', fixAll);
    $('auVerify').addEventListener('click', verify);

    $('auBody').addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.au-fix');
      if (btn) fixSingle(Number(btn.getAttribute('data-i')));
    });

    $('auFilters').addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.au-tab');
      if (!btn) return;
      S.filter = btn.getAttribute('data-filter');
      render();
    });
  }

  function onShow() {
    if (!S.summary && !S.busy && window.ADMIN && window.ADMIN.isConnected() && getToken()) {
      scan();
    } else {
      render();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { bind(); render(); });
  } else {
    bind();
    render();
  }

  window.AuditPanel = { onShow: onShow, scan: scan, state: S };
})();
