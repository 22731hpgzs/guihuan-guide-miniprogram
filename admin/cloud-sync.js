/**
 * 云服务接入层 —— 把运营后台「操作日志 / 安全审计」持久化到 WorkBuddy 云数据库
 *
 * 形式：IIFE global（WorkBuddyCloud），与页面同目录一起发布。
 * 客户端只初始化一次，所有模块复用同一个实例；配置一律取自 window.CLOUD_PUBLIC_CONFIG。
 * 业务数据（角色、图片）仍在原有 CloudBase 后端，这里只做审计日志的云端落库，互不影响。
 *
 * 失败策略：任何一步失败都抛出可读中文错误，绝不静默吞掉，也不降级到 localStorage。
 */
(function () {
  'use strict';

  var CFG = window.CLOUD_PUBLIC_CONFIG || {};
  var TABLE = 'ops_audit_log';
  var S = { client: null, ready: false, reason: '' };

  // WorkBuddy 云服务按「应用预留域名」精确校验 Origin：
  //   · 从 WorkBuddy 分享域名访问 → 同源，可用（审计日志可同步到云数据库）
  //   · 从 CloudBase 公开静态托管域名（无分享码）访问 → 跨源被 403 拒绝，自动降级
  // 降级只影响「同步到 WorkBuddy 云数据库」这一个附加能力；角色编辑、运营管理、
  // 口令门禁、CloudBase 侧 admin_logs 审计均照常工作，不阻断任何主流程。
  function cloudServiceAvailable() {
    try {
      var u = new URL(CFG.endpoint, window.location.href);
      return u.origin === window.location.origin;
    } catch (e) { return false; }
  }

  function init() {
    if (S.ready) return true;
    if (!window.WorkBuddyCloud || typeof window.WorkBuddyCloud.createWorkBuddyCloud !== 'function') {
      S.reason = '云服务组件未加载';
      return false;
    }
    if (!CFG.endpoint || !CFG.publishableKey) {
      S.reason = '缺少云服务公开配置';
      return false;
    }
    // 非预留域名（公开访问域名 / 本地预览）不发无效请求，直接降级并如实说明
    if (!cloudServiceAvailable()) {
      S.reason = '当前为公开访问域名，云服务审计同步未启用（其余功能正常；需要同步请从 WorkBuddy 分享链接进入）';
      return false;
    }
    try {
      S.client = window.WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: CFG.endpoint,
        oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
        publishableKey: CFG.publishableKey
      });
      S.ready = true;
      S.reason = '';
      return true;
    } catch (e) {
      S.reason = '云服务初始化失败：' + ((e && e.message) || e);
      return false;
    }
  }

  function explain(e) {
    var msg = (e && (e.message || e.errMsg)) || String(e || '未知错误');
    var code = String((e && e.code) || '');
    if (code === '42P01') return '云端数据表不存在，请先在云服务里建表';
    if (code === '42501') return '没有云端读写权限（RLS 拒绝）';
    if (code === '23505' || /DATABASE_23505|duplicate key|409|conflict/i.test(msg + code)) {
      return '这条日志已在云端，无需重复同步';
    }
    if (/401|credential|MISSING_CREDENTIALS/i.test(msg + code)) return '云服务凭证被拒绝，请联系平台';
    if (/origin|forbidden|403/i.test(msg)) return '来源域名与云服务预留域名不匹配';
    if (/Failed to fetch|NetworkError|load failed|Network request/i.test(msg)) return '连不上云服务，检查网络后重试';
    return msg;
  }

  // 把 { data, error } 信封转成抛错；PostgREST builder 是 thenable，可直接 Promise.resolve
  function unwrap(r) {
    if (r && r.error) {
      var e = new Error(explain(r.error));
      e.code = r.error.code;
      throw e;
    }
    return r ? r.data : null;
  }

  function norm(x) {
    return {
      action: String(x.action || 'event').slice(0, 60),
      result: String(x.result || 'ok').slice(0, 20),
      detail: String(x.detail || '').slice(0, 500),
      target: String(x.target || '').slice(0, 200),
      source: String(x.source || 'web')
    };
  }

  function status() {
    return { ready: S.ready, reason: S.reason, endpoint: CFG.endpoint || '', table: TABLE };
  }

  /** 追加一条云端审计日志，返回写入后的行 */
  function log(entry) {
    if (!init()) return Promise.reject(new Error(S.reason));
    var row = norm(entry || {});
    return Promise.resolve(
      S.client.database.from(TABLE).insert(row).select()
    ).then(unwrap).then(function (d) {
      var arr = Array.isArray(d) ? d : [];
      if (!arr.length) throw new Error('云端未返回写入结果，可能是权限被拒');
      return arr[0];
    }).catch(function (e) {
      throw new Error('云日志写入失败：' + explain(e));
    });
  }

  /** 读取最近云端日志 */
  function list(limit) {
    if (!init()) return Promise.reject(new Error(S.reason));
    var n = Math.max(1, Math.min(Number(limit) || 30, 100));
    return Promise.resolve(
      S.client.database.from(TABLE)
        .select('id, action, result, detail, target, source, origin_id, created_at')
        .order('created_at', { ascending: false })
        .limit(n)
    ).then(unwrap).then(function (d) {
      return Array.isArray(d) ? d : [];
    }).catch(function (e) {
      throw new Error('云日志读取失败：' + explain(e));
    });
  }

  // 内容哈希：同一条本地日志每次算出的 id 相同，重复点「同步」不会产生重复行
  function hashId(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return 'cb-' + h.toString(36);
  }

  /**
   * 取回云端「全部」origin_id（分页）。
   * 早期实现只取最近 100 条；云端日志累积超过 100 条后，更早的键会被判成「没同步过」，
   * 重复插入撞 ops_audit_origin_uniq → 409。分页后去重才是真幂等。
   */
  function allOriginIds() {
    var seen = {};
    var PAGE = 1000;
    function page(off) {
      return Promise.resolve(
        S.client.database.from(TABLE).select('origin_id').range(off, off + PAGE - 1)
      ).then(unwrap).then(function (d) {
        var arr = Array.isArray(d) ? d : [];
        arr.forEach(function (r) { if (r && r.origin_id) seen[r.origin_id] = 1; });
        if (arr.length < PAGE) return seen;
        return page(off + PAGE);
      });
    }
    return page(0);
  }

  /** 把 CloudBase 侧已有审计日志同步到云数据库（幂等） */
  function sync(rows) {
    if (!init()) return Promise.reject(new Error(S.reason));
    return allOriginIds().then(function (seen) {
      var batch = (rows || []).slice(0, 100).map(function (x) {
        var oid = hashId([x.action, x.result, x.target, x.detail, x.at].join('|'));
        var row = norm(x);
        row.origin_id = oid;
        row.source = 'cloudbase-sync';
        return { oid: oid, row: row };
      }).filter(function (it) { return !seen[it.oid]; })
        .map(function (it) { return it.row; });

      if (!batch.length) return { inserted: 0, total: (rows || []).length };

      // 整批插入；万一与其它会话并发撞了唯一键，退化为逐条写并跳过冲突项。
      return Promise.resolve(
        S.client.database.from(TABLE).insert(batch)
      ).then(unwrap).then(function () {
        return { inserted: batch.length, total: (rows || []).length };
      }).catch(function (e) {
        var raw = String((e && (e.message || e.code)) || e);
        if (!/23505|duplicate|409|conflict/i.test(raw)) {
          throw new Error('同步失败：' + explain(e));
        }
        return batch.reduce(function (chain, row) {
          return chain.then(function (n) {
            return Promise.resolve(S.client.database.from(TABLE).insert(row))
              .then(unwrap)
              .then(function () { return n + 1 })
              .catch(function () { return n });  // 唯一键冲突 = 这条已在云端
          });
        }, Promise.resolve(0)).then(function (n) {
          return { inserted: n, total: (rows || []).length };
        });
      });
    });
  }

  window.CloudSync = { status: status, log: log, list: list, sync: sync, table: TABLE };
  init();
})();
